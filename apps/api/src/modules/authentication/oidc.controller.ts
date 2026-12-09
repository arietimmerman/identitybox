import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsString, Length, Matches } from 'class-validator';
import { Request } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import * as oidc from 'openid-client';
import { requestAttribution } from '../../platform/database/request-attribution';
import { TenantContext } from '../../platform/database/tenant-context';
import { callbackUrl } from '../../platform/security/oidc-security';
import { AuthRequest, hashToken, TenantId } from './auth.context';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { IdentityProviders } from './identity-providers.service';
import { Provider } from './identity-providers.types';

export class CompleteBody {
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) state!: string;
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) browserSecret!: string;
  @IsOptional() @IsString() @Length(1, 8192) code?: string;
  @IsOptional() @IsString() @Length(1, 200) error?: string;
  @IsOptional() @IsString() @Length(1, 2000) iss?: string;
}

@Controller('auth/oidc')
export class OidcController {
  private readonly attempts = new Map<string, { count: number; until: number }>();
  constructor(
    private readonly context: TenantContext,
    private readonly providers: IdentityProviders,
    private readonly auth: AuthService,
  ) {}
  private limit(req: Request) {
    const now = Date.now();
    for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
    const key = req.ip ?? 'unknown';
    const entry = this.attempts.get(key) ?? { count: 0, until: now + 60000 };
    if (this.attempts.size >= 10000 && !this.attempts.has(key))
      throw new HttpException('Try again later', 429);
    this.attempts.set(key, entry);
    if (++entry.count > 60) throw new HttpException('Try again in a minute', 429);
  }
  @Get('providers')
  available(@TenantId() tenant: string) {
    return this.context.run(tenant, randomUUID(), (manager) =>
      manager.query(
        'SELECT id,name FROM identity_providers WHERE tenant_id=$1 AND enabled ORDER BY name,id',
        [tenant],
      ),
    );
  }
  @Get('accounts')
  @UseGuards(AuthGuard)
  accounts(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.context.run(tenant, randomUUID(), (manager) =>
      manager.query(
        `SELECT p.id,p.name,EXISTS (SELECT 1 FROM external_identities e WHERE e.provider_id=p.id AND e.tenant_id=p.tenant_id AND e.user_id=$2) AS linked FROM identity_providers p WHERE p.tenant_id=$1 AND p.enabled ORDER BY p.name,p.id`,
        [tenant, req.userId],
      ),
    );
  }
  @Post(':id/start')
  start(
    @TenantId() tenant: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request,
  ) {
    this.limit(req);
    return this.begin(tenant, id);
  }
  @Post(':id/link')
  @UseGuards(AuthGuard)
  link(
    @TenantId() tenant: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: AuthRequest,
  ) {
    this.limit(req);
    if (req.oauthClientId)
      throw new ForbiddenException('Use a direct human login to link a login provider');
    return this.begin(tenant, id, req);
  }
  private async begin(tenant: string, id: string, req?: AuthRequest) {
    const provider = await this.providers.get(tenant, id);
    if (!provider.enabled) throw new NotFoundException('Identity provider is disabled');
    let config: oidc.Configuration;
    try {
      config = await this.providers.configuration(provider);
    } catch {
      throw new HttpException(
        'The identity provider is unavailable. Try again later or use a magic link.',
        503,
      );
    }
    const state = randomBytes(32).toString('base64url');
    const browserSecret = randomBytes(32).toString('base64url');
    const nonce = oidc.randomNonce();
    const verifier = oidc.randomPKCECodeVerifier();
    const authorizationUrl = oidc.buildAuthorizationUrl(config, {
      redirect_uri: callbackUrl(tenant),
      scope: provider.scopes,
      response_type: 'code',
      response_mode: 'query',
      state,
      nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
    });
    await this.context.run(tenant, randomUUID(), async (manager) => {
      await manager.query('DELETE FROM oidc_flows WHERE expires_at<=now()');
      await manager.query(
        `INSERT INTO oidc_flows (state_hash,tenant_id,provider_id,provider_version,browser_hash,verifier,nonce,linking_user_id,session_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          hashToken(state),
          tenant,
          id,
          provider.version,
          hashToken(browserSecret),
          verifier,
          nonce,
          req?.userId ?? null,
          req ? hashToken(req.headers.authorization!.slice(7)) : null,
        ],
      );
    });
    return { authorizationUrl: authorizationUrl.href, state, browserSecret };
  }
  @Post(':id/complete')
  async complete(
    @TenantId() tenant: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request,
    @Body() body: CompleteBody,
  ) {
    this.limit(req);
    // Consume before contacting the provider: failed or concurrent callbacks cannot replay a flow.
    const flow = await this.context.run(tenant, randomUUID(), async (manager) => {
      const [row] = await manager.query(
        `WITH consumed AS (DELETE FROM oidc_flows WHERE state_hash=$1 AND tenant_id=$2 AND provider_id=$3 AND browser_hash=$4 AND expires_at>now() RETURNING *) SELECT * FROM consumed`,
        [hashToken(body.state), tenant, id, hashToken(body.browserSecret)],
      );
      if (!row)
        throw new UnauthorizedException(
          'Login expired or was started in a different browser. Start again.',
        );
      return row;
    });
    if (body.error || !body.code)
      throw new UnauthorizedException('Login was cancelled or rejected by the identity provider');
    if (flow.linking_user_id) {
      const session = await this.auth.validateSession(tenant, req.headers.authorization);
      if (session.oauthClientId)
        throw new ForbiddenException('Use a direct human login to link a login provider');
      const user = session.userId;
      // This callback authenticates manually after consuming the browser-bound flow.
      // Preserve attribution for the external identity link written below.
      Object.assign(req, session);
      const attribution = requestAttribution.getStore();
      if (attribution) Object.assign(attribution, session);
      if (
        user !== flow.linking_user_id ||
        hashToken(req.headers.authorization!.slice(7)) !== flow.session_hash
      )
        throw new UnauthorizedException('Log in again before linking your account');
    }
    const provider = await this.providers.get(tenant, id);
    if (!provider.enabled || provider.version !== flow.provider_version)
      throw new UnauthorizedException('Provider settings changed. Start login again.');
    let claims: oidc.IDToken;
    try {
      const config = await this.providers.configuration(provider);
      const url = new URL(callbackUrl(tenant));
      url.searchParams.set('code', body.code);
      url.searchParams.set('state', body.state);
      if (body.iss) url.searchParams.set('iss', body.iss);
      const tokens = await oidc.authorizationCodeGrant(config, url, {
        expectedState: body.state,
        expectedNonce: flow.nonce,
        pkceCodeVerifier: flow.verifier,
        idTokenExpected: true,
      });
      claims = tokens.claims()!;
      if (!claims.sub || claims.iss !== provider.issuer) throw new Error('Missing identity');
      // Provider access/refresh tokens are deliberately never persisted or sent to the browser.
    } catch {
      throw new UnauthorizedException(
        'Unable to verify the identity provider response. Start login again.',
      );
    }
    return this.context.run(
      tenant,
      randomUUID(),
      async (manager) => {
        const [current]: Provider[] = await manager.query(
          'SELECT * FROM identity_providers WHERE tenant_id=$1 AND id=$2 FOR SHARE',
          [tenant, id],
        );
        if (!current?.enabled || current.version !== flow.provider_version)
          throw new UnauthorizedException('Provider settings changed. Start login again.');
        await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
          `${tenant}:${id}:${claims.iss}:${claims.sub}`,
        ]);
        const [identity] = await manager.query(
          'SELECT user_id FROM external_identities WHERE tenant_id=$1 AND provider_id=$2 AND issuer=$3 AND subject=$4',
          [tenant, id, claims.iss, claims.sub],
        );
        let user = identity?.user_id;
        if (flow.linking_user_id) {
          if (user && user !== flow.linking_user_id)
            throw new ConflictException('This provider account is already linked to another user');
          const [existing] = await manager.query(
            'SELECT subject FROM external_identities WHERE tenant_id=$1 AND provider_id=$2 AND user_id=$3',
            [tenant, id, flow.linking_user_id],
          );
          if (existing && existing.subject !== claims.sub)
            throw new ConflictException(
              'Your account is already linked to a different account at this provider',
            );
          user = flow.linking_user_id;
        } else if (!user) {
          if (
            !current.allow_signup ||
            claims.email_verified !== true ||
            typeof claims.email !== 'string'
          )
            throw new ForbiddenException(
              'Log in with a magic link and connect your provider account first.',
            );
          const email = claims.email.trim().toLowerCase();
          const candidates = await manager.query(
            "SELECT id FROM identities WHERE tenant_id=$1 AND lower(trim(email))=$2 AND status='active' LIMIT 2",
            [tenant, email],
          );
          if (candidates.length !== 1)
            throw new ForbiddenException(
              'No unique onboarded identity matches this verified email. Contact your administrator.',
            );
          await manager.query('SELECT onboard_identity_login($1,$2)', [tenant, candidates[0].id]);
          const [existing] = await manager.query(
            'SELECT id FROM users WHERE tenant_id=$1 AND identity_id=$2 AND lower(email)=$3 AND platform_user_enabled(tenant_id,id)',
            [tenant, candidates[0].id, email],
          );
          if (!existing) throw new ForbiddenException('This identity has no enabled login account');
          user = existing.id;
        }
        const [bound] = await manager.query(
          'SELECT subject FROM external_identities WHERE tenant_id=$1 AND provider_id=$2 AND user_id=$3',
          [tenant, id, user],
        );
        if (bound && bound.subject !== claims.sub)
          throw new ConflictException(
            'This user is already linked to another account at this provider',
          );
        await manager.query("SELECT set_config('app.actor', $1, true)", [user]);
        if (!identity)
          await manager.query(
            'INSERT INTO external_identities (tenant_id,provider_id,user_id,issuer,subject) VALUES ($1,$2,$3,$4,$5)',
            [tenant, id, user, claims.iss, claims.sub],
          );
        if (flow.linking_user_id) return { linked: true };
        return { token: await this.auth.issue(manager, tenant, user, 'session') };
      },
      flow.linking_user_id ?? 'auth:oidc',
    );
  }
}
