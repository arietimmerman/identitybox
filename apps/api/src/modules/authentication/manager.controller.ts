import { hostingRoutes } from '../hosting/hosting-routing';
import { PublicMcp } from './public-mcp.service';
import { OAuthAuthorizeBody } from './oauth.dto';
import { forkNavigation } from '../tenants/fork-navigation';
import { CreateForkBody, OpenForkBody } from '../tenants/tenant-forks.dto';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  Post,
  Param,
  Query,
  Req,
  UnauthorizedException,
  NotFoundException,
  ServiceUnavailableException,
  HttpException,
  ParseUUIDPipe,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  ValidateNested,
  Equals,
} from 'class-validator';
import { Request } from 'express';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { MailDelivery } from '../../platform/mail/mail-delivery';
import { TenantContext } from '../../platform/database/tenant-context';
import { AuthService } from './auth.service';
import { hashToken, isDevelopment } from './auth.context';
import { EmailBody, TokenBody } from './auth.dto';
import { CompleteBody } from './oidc.controller';
import { createManagedTenant } from '../tenants/tenant-create';

class ManagerMagicBody extends EmailBody {
  @IsOptional() @ValidateNested() @Type(() => OAuthAuthorizeBody) mcp?: OAuthAuthorizeBody;
}
class ManagerMcpBody extends OAuthAuthorizeBody {
  @IsUUID() tenantId!: string;
  @Equals(true) consent!: boolean;
}
class CreateTenantBody {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 120)
  name!: string;

  @IsOptional()
  @IsBoolean()
  demo?: boolean;
}

@Controller('auth/manager')
export class ManagerController {
  private attempts = new Map<string, { count: number; until: number }>();
  constructor(
    private readonly source: DataSource,
    private readonly mail: MailDelivery,
    private readonly context: TenantContext,
    private readonly auth: AuthService,
    private readonly publicMcp: PublicMcp,
  ) {}
  private limit(req: Request) {
    const now = Date.now();
    for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
    const key = req.ip ?? 'unknown';
    const entry = this.attempts.get(key) ?? { count: 0, until: now + 60000 };
    if (this.attempts.size >= 10000 && !this.attempts.has(key))
      throw new HttpException('Try again later', 429);
    this.attempts.set(key, entry);
    if (++entry.count > 20) throw new HttpException('Try again in a minute', 429);
  }
  private origin() {
    const origin = process.env.APP_ORIGIN ?? (isDevelopment() ? 'http://localhost:5173' : '');
    if (!origin) throw new ServiceUnavailableException('APP_ORIGIN is required');
    return origin.replace(/\/$/, '');
  }
  private async session(req: Request) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    const [row] = await this.source.query(
      `SELECT m.id,m.email FROM tenant_managers m JOIN manager_tokens t ON t.manager_id=m.id WHERE t.hash=$1 AND t.kind='session' AND t.expires_at>now()`,
      [hashToken(token ?? '')],
    );
    if (!row) throw new UnauthorizedException('Please log in to the tenant manager');
    return { ...row, hash: hashToken(token!) };
  }
  private async issue(email: string, kind: 'magic' | 'session') {
    const token = randomBytes(32).toString('base64url');
    await this.source.transaction(async (m) => {
      await m.query('INSERT INTO tenant_managers(email) VALUES($1) ON CONFLICT(email) DO NOTHING', [
        email,
      ]);
      await m.query('DELETE FROM manager_tokens WHERE expires_at<=now()');
      await m.query(
        `INSERT INTO manager_tokens(hash,manager_id,kind,expires_at) SELECT $1,id,$3,now()+$4*interval '1 second' FROM tenant_managers WHERE email=$2`,
        [hashToken(token), email, kind, kind === 'magic' ? 900 : 28800],
      );
    });
    return { token };
  }
  @Get('options') options() {
    return { developmentLogin: isDevelopment() };
  }
  @Post('development-login') async developmentLogin(@Body() body: EmailBody, @Req() req: Request) {
    if (!isDevelopment()) throw new NotFoundException();
    this.limit(req);
    return this.issue(body.email.trim().toLowerCase(), 'session');
  }
  @Get('session') async current(@Req() req: Request) {
    const { email } = await this.session(req);
    return { email };
  }
  @Post('magic-link') async magic(@Body() body: ManagerMagicBody, @Req() req: Request) {
    this.limit(req);
    if (body.mcp) await this.publicMcp.describe(body.mcp);
    const origin = this.origin();
    if (!this.mail.isConfigured() && !isDevelopment())
      throw new ServiceUnavailableException('Email delivery is not configured');
    const email = body.email.trim().toLowerCase();
    const { token } = await this.issue(email, 'magic');
    const url = `${origin}/${body.mcp ? `?mcp=${encodeURIComponent(JSON.stringify(body.mcp))}` : ''}#manager-token=${token}`;
    if (this.mail.isConfigured())
      await this.mail.send({
        to: email,
        subject: 'Log in to Identitybox tenant manager',
        text: `Use this link to log in to Identitybox. It expires in 15 minutes.\n\n${url}\n\nIf you did not request this email, you can ignore it.`,
        actionLabel: 'Log in to Identitybox',
        url,
      });
    else console.log(`[Development manager magic link] ${url}`);
    return { message: 'A login link has been sent to your email.' };
  }
  @Post('consume') async consume(@Body() body: TokenBody, @Req() req: Request) {
    this.limit(req);
    const [row] = await this.source.query(
      `WITH consumed AS (DELETE FROM manager_tokens WHERE hash=$1 AND kind='magic' AND expires_at>now() RETURNING manager_id) SELECT m.email FROM consumed c JOIN tenant_managers m ON m.id=c.manager_id`,
      [hashToken(body.token)],
    );
    if (!row) throw new UnauthorizedException('This login link is invalid or expired');
    return this.issue(row.email, 'session');
  }
  @Post('mcp/authorize') async authorizeMcp(@Req() req: Request, @Body() body: ManagerMcpBody) {
    this.limit(req);
    const manager = await this.session(req);
    return this.publicMcp.authorize(body.tenantId, manager.id, body);
  }
  @Post('logout') async logout(@Req() req: Request) {
    const s = await this.session(req);
    await this.source.query('DELETE FROM manager_tokens WHERE hash=$1', [s.hash]);
    return { ok: true };
  }
  @Get('tenants') async tenants(@Req() req: Request, @Query('offset') offset?: string) {
    const s = await this.session(req);
    return this.source.query('SELECT * FROM hosting_manager_tenants($1,$2)', [
      s.hash,
      Math.floor(Math.max(0, Math.min(1000000, Number(offset) || 0))),
    ]);
  }
  @Post('tenants') async create(@Req() req: Request, @Body() body: CreateTenantBody) {
    this.limit(req);
    const s = await this.session(req);
    try {
      return await createManagedTenant(this.source, s.hash, body.name, body.demo ?? false);
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException('This tenant name is already in use');
      throw error;
    }
  }
  @Get('forks') async forks(@Req() req: Request) {
    const s = await this.session(req);
    return this.source.query('SELECT * FROM manager_forks($1)', [s.hash]);
  }
  @Post('demos/:id/fork') async forkDemo(
    @Req() req: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: CreateForkBody,
  ) {
    this.limit(req);
    const s = await this.session(req);
    const [demo] = await this.source.query('SELECT * FROM public_demo($1)', [id]);
    if (!demo) throw new NotFoundException('Public demo not found');
    const [job] = await this.source.query('SELECT request_demo_fork($1,$2,$3,$4) AS id', [
      id,
      s.hash,
      body.name,
      body.idempotencyKey,
    ]);
    return job;
  }
  @Post('tenants/:id/open') async open(
    @Req() req: Request,
    @Body() body: OpenForkBody,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const s = await this.session(req);
    const destination = hostingRoutes()[id];
    if (destination) {
      if (destination.state !== 'ready')
        throw new ServiceUnavailableException('Tenant deployment is under maintenance');
      const response = await fetch(`http://127.0.0.1:${destination.port}/auth/hosting/open`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', 'X-Hosting-Token': destination.token },
        body: JSON.stringify({ tenantId: id, managerId: s.id }),
      });
      if (!response.ok)
        throw new UnauthorizedException('Tenant is unavailable or access is disabled');
      return response.json();
    }
    return this.context
      .run(
        id,
        randomUUID(),
        async (m) => {
          const [owned] = await m.query(
            'SELECT user_id FROM managed_tenants WHERE manager_id=$1 AND tenant_id=$2',
            [s.id, id],
          );
          if (!owned) throw new UnauthorizedException('You do not manage this tenant');
          const [tenant] = await m.query('SELECT source_tenant_id FROM tenants WHERE id=$1', [id]);
          const navigation =
            body.sourceTenantId && tenant.source_tenant_id === body.sourceTenantId
              ? forkNavigation(id, body.returnHash ?? '')
              : '';
          return { token: await this.auth.issue(m, id, owned.user_id, 'session'), navigation };
        },
        'manager:' + s.id,
      )
      .catch((error) => {
        if (error instanceof NotFoundException)
          throw new UnauthorizedException('You do not manage this tenant');
        throw error;
      });
  }

  private provider(name: string) {
    if (!['google', 'github'].includes(name)) throw new UnauthorizedException('Unknown provider');
    const prefix = `MANAGER_${name.toUpperCase()}`;
    const client = process.env[`${prefix}_CLIENT_ID`],
      secret = process.env[`${prefix}_CLIENT_SECRET`];
    if (!client || !secret) throw new ServiceUnavailableException('Provider is not configured');
    return { client, secret, redirect: `${this.origin()}/manager/${name}/callback` };
  }
  @Get('providers') providers() {
    return ['github', 'google'].filter(
      (p) =>
        process.env[`MANAGER_${p.toUpperCase()}_CLIENT_ID`] &&
        process.env[`MANAGER_${p.toUpperCase()}_CLIENT_SECRET`],
    );
  }
  @Post(':provider/start') async start(@Param('provider') provider: string, @Req() req: Request) {
    this.limit(req);
    const p = this.provider(provider);
    const state = randomBytes(32).toString('base64url'),
      browserSecret = randomBytes(32).toString('base64url'),
      verifier = randomBytes(32).toString('base64url');
    await this.source.query('DELETE FROM manager_oauth WHERE expires_at<=now()');
    await this.source.query(
      'INSERT INTO manager_oauth(state_hash,browser_hash,provider,verifier) VALUES($1,$2,$3,$4)',
      [hashToken(state), hashToken(browserSecret), provider, verifier],
    );
    const url = new URL(
      provider === 'github'
        ? 'https://github.com/login/oauth/authorize'
        : 'https://accounts.google.com/o/oauth2/v2/auth',
    );
    for (const [key, value] of Object.entries({
      client_id: p.client,
      redirect_uri: p.redirect,
      response_type: 'code',
      scope: provider === 'github' ? 'user:email' : 'openid email',
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }))
      url.searchParams.set(key, value);
    return { authorizationUrl: url.href, state, browserSecret };
  }
  @Post(':provider/complete') async complete(
    @Param('provider') provider: string,
    @Req() req: Request,
    @Body() body: CompleteBody,
  ) {
    this.limit(req);
    const p = this.provider(provider);
    const [flow] = await this.source.query(
      'WITH consumed AS (DELETE FROM manager_oauth WHERE state_hash=$1 AND browser_hash=$2 AND provider=$3 AND expires_at>now() RETURNING *) SELECT * FROM consumed',
      [hashToken(body.state), hashToken(body.browserSecret), provider],
    );
    if (!flow || !body.code || body.error)
      throw new UnauthorizedException('Login expired or was rejected. Start again.');
    const json = async (url: string, init: RequestInit) => {
      const r = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(15000),
        redirect: 'error',
      });
      if (!r.ok) throw new UnauthorizedException('Unable to verify provider login');
      return r.json();
    };
    const tokens = await json(
      provider === 'github'
        ? 'https://github.com/login/oauth/access_token'
        : 'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: p.client,
          client_secret: p.secret,
          code: body.code,
          redirect_uri: p.redirect,
          grant_type: 'authorization_code',
          code_verifier: flow.verifier,
        }),
      },
    );
    if (typeof tokens.access_token !== 'string')
      throw new UnauthorizedException('Provider did not issue an access token');
    const headers = {
      Authorization: `Bearer ${tokens.access_token}`,
      Accept: 'application/json',
      'User-Agent': 'Identitybox',
    };
    let email: string | undefined;
    if (provider === 'github') {
      const emails = await json('https://api.github.com/user/emails', { headers });
      email = Array.isArray(emails)
        ? emails.find((e) => e.primary === true && e.verified === true)?.email
        : undefined;
    } else {
      const user = await json('https://openidconnect.googleapis.com/v1/userinfo', { headers });
      if (user.email_verified === true) email = user.email;
    }
    if (typeof email !== 'string' || !email.includes('@') || email.length > 254)
      throw new UnauthorizedException('A verified email address is required');
    return this.issue(email.trim().toLowerCase(), 'session');
  }
}
