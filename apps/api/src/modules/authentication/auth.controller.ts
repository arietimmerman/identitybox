import {
  Body,
  Controller,
  Get,
  HttpException,
  NotFoundException,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { MailDelivery } from '../../platform/mail/mail-delivery';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { AuthRequest, hashToken, isDevelopment, TenantId } from './auth.context';
import { EmailBody, MagicLinkBody, TokenBody, ImpersonationBody } from './auth.dto';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  private readonly attempts = new Map<string, { count: number; until: number }>();
  constructor(
    private readonly auth: AuthService,
    private readonly context: TenantContext,
    private readonly source: DataSource,
    private readonly mail: MailDelivery,
  ) {}
  private limit(req: Request) {
    const now = Date.now();
    for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
    const key = req.ip ?? 'unknown';
    const entry = this.attempts.get(key) ?? { count: 0, until: now + 60000 };
    if (this.attempts.size >= 10000 && !this.attempts.has(key))
      throw new HttpException('Try again later', 429);
    this.attempts.set(key, entry);
    if (++entry.count > 10) throw new HttpException('Try again in a minute', 429);
  }
  @Get('tenants')
  tenants() {
    if (!isDevelopment()) throw new NotFoundException();
    return this.source.query('SELECT * FROM development_tenants()');
  }
  @Get('session')
  @UseGuards(AuthGuard)
  session(@TenantId() tenant: string, @Req() req: AuthRequest) {
    if (req.anonymousDemo)
      return { userId: null, isAdmin: true, anonymousDemo: true, grants: [], impersonation: null };
    return this.context.run(
      tenant,
      randomUUID(),
      async (manager) => {
        const [user] = await manager.query(
          'SELECT platform_is_admin(tenant_id,id) AS is_admin FROM users WHERE id=$1 AND tenant_id=$2',
          [req.userId, tenant],
        );
        const grants = await manager.query(
          `SELECT p.resource,'read' AS action,p.scope,p.object_id AS "objectId",p.tag_id AS "tagId"
            FROM platform_memberships m JOIN platform_permissions p ON p.tenant_id=m.tenant_id AND p.id=m.permission_id
            JOIN authorizations a ON a.tenant_id=p.tenant_id AND a.id=p.id
            WHERE m.tenant_id=$1 AND m.user_id=$2 AND a.status='active' AND p.capability<>'platform.admin'
              AND platform_user_enabled(m.tenant_id,m.user_id)`,
          [tenant, req.userId],
        );
        const [target] = await manager.query(
          'SELECT email,identity_id FROM users WHERE tenant_id=$1 AND id=$2',
          [tenant, req.userId],
        );
        const [original] = req.impersonatorId
          ? await manager.query('SELECT email FROM users WHERE tenant_id=$1 AND id=$2', [
              tenant,
              req.impersonatorId,
            ])
          : [];
        return {
          userId: req.userId,
          oauthClientId: req.oauthClientId ?? null,
          isAdmin: user.is_admin,
          grants,
          impersonation: req.impersonatorId
            ? {
                userId: req.userId,
                identityId: target.identity_id,
                email: target.email,
                impersonatorId: req.impersonatorId,
                impersonatorEmail: original.email,
              }
            : null,
        };
      },
      req.userId,
    );
  }

  @Post('impersonation')
  @UseGuards(AuthGuard)
  impersonate(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: ImpersonationBody,
  ) {
    return this.auth.impersonate(tenant, req.userId, req.headers.authorization!, body.identityId);
  }

  @Post('impersonation/stop')
  @UseGuards(AuthGuard)
  stopImpersonation(@TenantId() tenant: string, @Req() req: AuthRequest, @Body() body: TokenBody) {
    return this.auth.stopImpersonation(tenant, req.userId, body.token, req.headers.authorization!);
  }

  @Post('magic-link')
  async magic(@TenantId() tenant: string, @Body() body: MagicLinkBody, @Req() req: Request) {
    this.limit(req);
    const origin = process.env.APP_ORIGIN ?? (isDevelopment() ? 'http://localhost:5173' : '');
    const configured = this.mail.isConfigured();
    if (!origin || (!configured && !isDevelopment()))
      throw new ServiceUnavailableException('Email delivery is not configured');
    await this.context.run(tenant, randomUUID(), async (manager) => {
      const candidates = await manager.query(
        "SELECT id FROM identities WHERE tenant_id=$1 AND lower(trim(email))=$2 AND status='active' LIMIT 2",
        [tenant, body.email],
      );
      if (candidates.length === 1)
        await manager.query('SELECT onboard_identity_login($1,$2)', [tenant, candidates[0].id]);
      const [user] = await manager.query('SELECT id FROM users WHERE tenant_id=$1 AND email=$2', [
        tenant,
        body.email,
      ]);
      if (!user) return;
      const token = await this.auth.issue(manager, tenant, user.id, 'magic');
      const continuation = body.oauth ? `?oauth=${encodeURIComponent(body.oauth)}` : '';
      const url = `${origin.replace(/\/$/, '')}/${tenant}/login${continuation}#token=${token}`;
      if (configured) {
        await this.mail.send({
          to: body.email,
          subject: 'Log in to Identitybox',
          text: `Use this link to log in to Identitybox. It expires in 15 minutes.\n\n${url}\n\nIf you did not request this email, you can ignore it.`,
          actionLabel: 'Log in to Identitybox',
          url,
        });
      } else console.log(`[Development magic link] ${url}`);
    });
    return { message: 'If this email belongs to this tenant, a login link has been sent.' };
  }
  @Post('consume')
  consume(@TenantId() tenant: string, @Body() body: TokenBody, @Req() req: Request) {
    this.limit(req);
    return this.context.run(tenant, randomUUID(), async (manager) => {
      const [row] = await manager.query(
        "WITH consumed AS (DELETE FROM auth_tokens WHERE hash=$1 AND tenant_id=$2 AND kind='magic' AND expires_at > now() RETURNING user_id) SELECT user_id FROM consumed",
        [hashToken(body.token), tenant],
      );
      if (!row) throw new UnauthorizedException('This login link is invalid or expired');
      return { token: await this.auth.issue(manager, tenant, row.user_id, 'session') };
    });
  }
  @Post('development-login')
  devLogin(@TenantId() tenant: string, @Body() body: EmailBody, @Req() req: Request) {
    if (!isDevelopment()) throw new NotFoundException();
    this.limit(req);
    return this.context.run(tenant, randomUUID(), async (manager) => {
      const [user] = await manager.query('SELECT id FROM users WHERE tenant_id=$1 AND email=$2', [
        tenant,
        body.email,
      ]);
      if (!user) throw new UnauthorizedException('No user with this email in this tenant');
      return { token: await this.auth.issue(manager, tenant, user.id, 'session') };
    });
  }
  @Post('logout')
  @UseGuards(AuthGuard)
  logout(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.context.run(
      tenant,
      randomUUID(),
      async (manager) => {
        await manager.query('DELETE FROM auth_tokens WHERE hash=$1', [
          hashToken(req.headers.authorization!.slice(7)),
        ]);
        return { ok: true };
      },
      req.userId,
    );
  }
}
