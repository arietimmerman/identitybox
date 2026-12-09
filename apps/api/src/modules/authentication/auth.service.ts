import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { EntityManager } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { hashToken } from './auth.context';

@Injectable()
export class AuthService {
  constructor(private readonly context: TenantContext) {}
  async issue(manager: EntityManager, tenant: string, user: string, kind: 'magic' | 'session') {
    const [enabled] = await manager.query(
      'SELECT platform_user_enabled($1,$2) AND NOT EXISTS(SELECT 1 FROM oauth_clients WHERE tenant_id=$1 AND user_id=$2) AS enabled',
      [tenant, user],
    );
    if (!enabled?.enabled) throw new UnauthorizedException('Login account is disabled');
    const token = randomBytes(32).toString('base64url');
    const seconds = kind === 'magic' ? 900 : 28800;
    await manager.query('DELETE FROM auth_tokens WHERE expires_at <= now()');
    await manager.query(
      "INSERT INTO auth_tokens (hash, tenant_id, user_id, kind, expires_at) VALUES ($1,$2,$3,$4,now() + $5 * interval '1 second')",
      [hashToken(token), tenant, user, kind, seconds],
    );
    return token;
  }
  async impersonate(tenant: string, user: string, authorization: string, identityId: string) {
    return this.context.run(
      tenant,
      randomUUID(),
      async (manager) => {
        const [parent] = await manager.query(
          `SELECT hash,expires_at FROM auth_tokens WHERE hash=$1 AND tenant_id=$2 AND user_id=$3
          AND kind='session' AND expires_at>now() AND impersonator_user_id IS NULL AND oauth_client_id IS NULL
          AND platform_is_admin(tenant_id,user_id)`,
          [hashToken(authorization.slice(7)), tenant, user],
        );
        if (!parent)
          throw new ForbiddenException(
            'Only administrators can start impersonation; nested impersonation is not allowed',
          );
        const [target] = await manager.query(
          `SELECT id FROM users WHERE tenant_id=$1 AND identity_id=$2 AND platform_user_enabled(tenant_id,id) AND NOT EXISTS(SELECT 1 FROM oauth_clients c WHERE c.tenant_id=users.tenant_id AND c.user_id=users.id)`,
          [tenant, identityId],
        );
        if (!target)
          throw new BadRequestException(
            'This identity has no enabled Identitybox login account. Provision login access before impersonating it.',
          );
        if (target.id === user)
          throw new BadRequestException('You are already logged in as this user');
        const id = randomUUID();
        await manager.query(
          'INSERT INTO impersonation_sessions(id,tenant_id,impersonator_user_id,user_id) VALUES($1,$2,$3,$4)',
          [id, tenant, user, target.id],
        );
        const token = randomBytes(32).toString('base64url');
        await manager.query(
          `INSERT INTO auth_tokens(hash,tenant_id,user_id,kind,expires_at,impersonator_user_id,parent_hash,impersonation_id)
          VALUES($1,$2,$3,'session',LEAST($4,now()+interval '1 hour'),$5,$6,$7)`,
          [hashToken(token), tenant, target.id, parent.expires_at, user, parent.hash, id],
        );
        return { token };
      },
      user,
    );
  }

  async stopImpersonation(tenant: string, user: string, token: string, authorization: string) {
    return this.context.run(
      tenant,
      randomUUID(),
      async (manager) => {
        await manager.query(
          `DELETE FROM auth_tokens WHERE hash=$1 AND tenant_id=$2 AND impersonator_user_id IS NOT NULL
          AND (hash=$3 OR (parent_hash=$3 AND impersonator_user_id=$4))`,
          [hashToken(token), tenant, hashToken(authorization.slice(7)), user],
        );
        return { ok: true };
      },
      user,
    );
  }

  async isAdministrator(tenant: string, user: string) {
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        const [r] = await m.query('SELECT platform_is_admin($1,$2) AS allowed', [tenant, user]);
        return r.allowed === true;
      },
      user,
    );
  }
  async validate(tenant: string, authorization?: string): Promise<string> {
    return (await this.validateSession(tenant, authorization)).userId;
  }

  async validateSession(
    tenant: string,
    authorization?: string,
    resource?: string,
  ): Promise<{ userId: string; impersonatorId?: string; oauthClientId?: string }> {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? '');
    if (!match) throw new UnauthorizedException('Please log in');
    return this.context.run(tenant, randomUUID(), async (manager) => {
      const [row] = await manager.query(
        `SELECT t.user_id,t.impersonator_user_id,t.oauth_client_id,t.resource FROM auth_tokens t WHERE t.hash=$1 AND t.tenant_id=$2
          AND t.kind='session' AND t.expires_at > now() AND platform_user_enabled(t.tenant_id,t.user_id)
          AND (t.oauth_client_id IS NULL OR EXISTS(SELECT 1 FROM oauth_clients c LEFT JOIN users cu ON cu.tenant_id=c.tenant_id AND cu.id=c.user_id LEFT JOIN identities ci ON ci.tenant_id=cu.tenant_id AND ci.id=cu.identity_id WHERE c.tenant_id=t.tenant_id AND c.id=t.oauth_client_id AND c.enabled AND (c.dynamic_registration OR (cu.enabled AND ci.status='active')) AND ((t.oauth_grant='client_credentials' AND c.client_credentials AND c.user_id=t.user_id) OR (t.oauth_grant='authorization_code' AND c.authorization_code))))
          AND (t.impersonator_user_id IS NULL OR (
            platform_is_admin(t.tenant_id,t.impersonator_user_id) AND EXISTS(
              SELECT 1 FROM auth_tokens p WHERE p.hash=t.parent_hash AND p.tenant_id=t.tenant_id
              AND p.kind='session' AND p.oauth_client_id IS NULL AND p.expires_at>now()
              AND ((p.user_id=t.impersonator_user_id AND p.impersonator_user_id IS NULL)
                OR (t.oauth_client_id IS NOT NULL AND p.user_id=t.user_id
                  AND p.impersonator_user_id=t.impersonator_user_id AND p.impersonation_id=t.impersonation_id
                  AND EXISTS(SELECT 1 FROM auth_tokens a WHERE a.hash=p.parent_hash AND a.tenant_id=t.tenant_id
                    AND a.user_id=t.impersonator_user_id AND a.kind='session' AND a.oauth_client_id IS NULL
                    AND a.impersonator_user_id IS NULL AND a.expires_at>now())))
            )))`,
        [hashToken(match[1]), tenant],
      );
      if (
        !row ||
        (row.resource && row.resource !== resource) ||
        (row?.oauth_client_id && resource && row.resource !== resource)
      )
        throw new UnauthorizedException('Session expired, invalid or issued for another resource');
      return {
        userId: row.user_id,
        impersonatorId: row.impersonator_user_id ?? undefined,
        oauthClientId: row.oauth_client_id ?? undefined,
      };
    });
  }
}
