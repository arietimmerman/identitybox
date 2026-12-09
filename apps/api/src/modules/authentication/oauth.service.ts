import { validOffset } from '../../platform/validation/pagination';
import { mcpResource, oauthOrigin } from './oauth-metadata';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes, randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { TenantContext } from '../../platform/database/tenant-context';
import { hashToken } from './auth.context';
import {
  OAuthAuthorizeBody,
  OAuthClientBody,
  OAuthTokenBody,
  OAuthRegistrationBody,
} from './oauth.dto';

export function validateRedirectUris(uris: string[]) {
  for (const uri of uris) {
    let url: URL;
    try {
      url = new URL(uri);
    } catch {
      throw new BadRequestException('Invalid redirect URI');
    }
    if (
      uri.includes('#') ||
      /[\u0000-\u0020\u007f]/.test(uri) ||
      url.hash ||
      url.username ||
      url.password ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
    )
      throw new BadRequestException(
        'Redirect URIs require HTTPS (HTTP is allowed for loopback development) and no fragments or credentials',
      );
  }
}
const projection = `c.id,c.name,c.enabled,c.client_credentials,c.authorization_code,c.redirect_uris,c.dynamic_registration,c.token_endpoint_auth_method,u.identity_id`;
@Injectable()
export class OAuthClients {
  constructor(private readonly context: TenantContext) {}
  register(tenant: string, body: OAuthRegistrationBody) {
    validateRedirectUris(body.redirect_uris);
    if (
      !body.redirect_uris.length ||
      (body.grant_types !== undefined && !body.grant_types.includes('authorization_code')) ||
      body.response_types?.length === 0
    )
      throw new BadRequestException('A redirect URI and authorization code grant are required');
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          'oauth-registration:' + tenant,
        ]);
        // Reclaim abandoned registrations, never credentials with live grants. All queries remain tenant scoped.
        await m.query('DELETE FROM oauth_codes WHERE tenant_id=$1 AND expires_at<=now()', [tenant]);
        await m.query('DELETE FROM auth_tokens WHERE tenant_id=$1 AND expires_at<=now()', [tenant]);
        await m.query(
          `DELETE FROM oauth_clients c WHERE c.tenant_id=$1 AND c.dynamic_registration AND c.public_mcp_client_id IS NULL
          AND c.registration_expires_at<=now()
          AND NOT EXISTS(SELECT 1 FROM auth_tokens t WHERE t.tenant_id=c.tenant_id AND t.oauth_client_id=c.id)
          AND NOT EXISTS(SELECT 1 FROM oauth_codes g WHERE g.tenant_id=c.tenant_id AND g.client_id=c.id)
          AND NOT EXISTS(SELECT 1 FROM history_change_sets h WHERE h.tenant_id=c.tenant_id AND h.oauth_client_id=c.id)`,
          [tenant],
        );
        const [count] = await m.query(
          'SELECT count(*)::int AS n FROM oauth_clients WHERE tenant_id=$1 AND dynamic_registration',
          [tenant],
        );
        if (count.n >= 1000)
          throw new BadRequestException('Dynamic client registration limit reached');
        const secret = randomBytes(32).toString('base64url');
        const method = body.token_endpoint_auth_method ?? 'client_secret_basic';
        const [client] = await m.query(
          `INSERT INTO oauth_clients(tenant_id,name,secret_hash,client_credentials,authorization_code,redirect_uris,dynamic_registration,token_endpoint_auth_method,refresh_enabled)
        VALUES($1,$2,$3,false,true,$4,true,$5,$6) RETURNING id`,
          [
            tenant,
            body.client_name?.trim() || 'MCP client',
            hashToken(secret),
            JSON.stringify(body.redirect_uris),
            method,
            body.grant_types?.includes('refresh_token') ?? false,
          ],
        );
        return {
          client_id: client.id,
          client_name: body.client_name?.trim() || 'MCP client',
          redirect_uris: body.redirect_uris,
          token_endpoint_auth_method: method,
          grant_types: body.grant_types?.includes('refresh_token')
            ? ['authorization_code', 'refresh_token']
            : ['authorization_code'],
          response_types: ['code'],
          scope: 'identitybox',
          client_id_issued_at: Math.floor(Date.now() / 1000),
          ...(method === 'none' ? {} : { client_secret: secret, client_secret_expires_at: 0 }),
        };
      },
      'oauth:registration',
    );
  }
  private validateResource(
    tenant: string,
    resource?: string,
    dynamic = false,
    publicClient = false,
  ) {
    if (
      (resource || dynamic) &&
      resource !== (publicClient ? `${oauthOrigin()}/mcp` : mcpResource(tenant))
    )
      throw new BadRequestException('Invalid target resource');
  }
  list(tenant: string, actor: string, search: string, offset: number) {
    if (search.length > 200 || !validOffset(offset, 10000000))
      throw new BadRequestException('Invalid search or offset');
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        const params = [tenant, '%' + search.replace(/[!%_]/g, '!$&') + '%'];
        const [count] = await m.query(
          "SELECT count(*)::int AS total FROM oauth_clients WHERE tenant_id=$1 AND name ILIKE $2 ESCAPE '!'",
          params,
        );
        const items = await m.query(
          `SELECT ${projection} FROM oauth_clients c LEFT JOIN users u ON u.tenant_id=c.tenant_id AND u.id=c.user_id WHERE c.tenant_id=$1 AND c.name ILIKE $2 ESCAPE '!' ORDER BY c.name,c.id LIMIT 50 OFFSET $3`,
          [...params, offset],
        );
        return { items, total: count.total };
      },
      actor,
    );
  }
  save(tenant: string, actor: string, body: OAuthClientBody, id?: string) {
    validateRedirectUris(body.redirectUris);
    if (!body.name.trim() || (body.authorizationCode && !body.redirectUris.length))
      throw new BadRequestException('A name and registered redirect URI are required');
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        if (id) {
          const [existing] = await m.query(
            'SELECT dynamic_registration FROM oauth_clients WHERE tenant_id=$1 AND id=$2',
            [tenant, id],
          );
          if (existing?.dynamic_registration && (body.clientCredentials || !body.authorizationCode))
            throw new BadRequestException(
              'Dynamically registered clients only support delegated authorization',
            );
          const [client] = await m.query(
            `UPDATE oauth_clients SET name=$3,enabled=$4,client_credentials=$5,authorization_code=$6,redirect_uris=$7 WHERE tenant_id=$1 AND id=$2 RETURNING id`,
            [
              tenant,
              id,
              body.name.trim(),
              body.enabled,
              body.clientCredentials,
              body.authorizationCode,
              JSON.stringify(body.redirectUris),
            ],
          );
          if (!client) throw new NotFoundException('Client not found');
          return client;
        }
        const clientId = randomUUID();
        await m.query(
          `INSERT INTO identity_types(tenant_id,key,display_name,category) VALUES($1,'oauth-client','OAuth client','workload') ON CONFLICT DO NOTHING`,
          [tenant],
        );
        const [type] = await m.query(
          "SELECT category FROM identity_types WHERE tenant_id=$1 AND key='oauth-client'",
          [tenant],
        );
        if (type.category !== 'workload')
          throw new BadRequestException(
            'The oauth-client identity type must have workload category',
          );
        const [identity] = await m.query(
          `INSERT INTO identities(tenant_id,display_name,kind,source,external_id,owner_identity_id) SELECT $1,$2,'oauth-client','oauth-client',$3,identity_id FROM users WHERE tenant_id=$1 AND id=$4 RETURNING id`,
          [tenant, body.name.trim(), clientId, actor],
        );
        const [user] = await m.query(
          `INSERT INTO users(tenant_id,email,identity_id) VALUES($1,$2,$3) RETURNING id`,
          [tenant, clientId + '@oauth.invalid', identity.id],
        );
        await m.query(
          `INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,status,last_observed_at) SELECT $1,id,$2,$3,$4,'active',now() FROM applications WHERE tenant_id=$1 AND connector_type='platform'`,
          [tenant, identity.id, user.id, clientId + '@oauth.invalid'],
        );
        const secret = randomBytes(32).toString('base64url');
        await m.query(
          `INSERT INTO oauth_clients(id,tenant_id,user_id,name,secret_hash,enabled,client_credentials,authorization_code,redirect_uris) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            clientId,
            tenant,
            user.id,
            body.name.trim(),
            hashToken(secret),
            body.enabled,
            body.clientCredentials,
            body.authorizationCode,
            JSON.stringify(body.redirectUris),
          ],
        );
        return { id: clientId, identity_id: identity.id, clientSecret: secret };
      },
      actor,
    );
  }
  rotate(tenant: string, actor: string, id: string) {
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        const secret = randomBytes(32).toString('base64url');
        const [row] = await m.query(
          'UPDATE oauth_clients SET secret_hash=$3,credential_version=credential_version+1 WHERE tenant_id=$1 AND id=$2 RETURNING id',
          [tenant, id, hashToken(secret)],
        );
        if (!row) throw new NotFoundException('Client not found');
        return { id, clientSecret: secret };
      },
      actor,
    );
  }
  describe(tenant: string, body: OAuthAuthorizeBody) {
    return this.context.run(tenant, undefined, async (m) => {
      const [client] = await m.query(
        `SELECT name,dynamic_registration,public_mcp_client_id FROM oauth_clients WHERE tenant_id=$1 AND id=$2 AND enabled AND authorization_code AND redirect_uris ? $3`,
        [tenant, body.client_id, body.redirect_uri],
      );
      if (!client) throw new BadRequestException('Invalid client or redirect URI');
      this.validateResource(
        tenant,
        body.resource,
        client.dynamic_registration,
        !!client.public_mcp_client_id,
      );
      return {
        name: client.name,
        redirectUri: body.redirect_uri,
        resource: body.resource,
        scope: body.scope ?? 'identitybox',
        dynamicRegistration: client.dynamic_registration,
      };
    });
  }
  authorize(tenant: string, actor: string, body: OAuthAuthorizeBody, impersonation?: string) {
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        const [client] = await m.query(
          `SELECT c.id,c.dynamic_registration,c.public_mcp_client_id FROM oauth_clients c WHERE c.tenant_id=$1 AND c.id=$2 AND c.enabled AND c.authorization_code AND c.redirect_uris ? $3 FOR SHARE`,
          [tenant, body.client_id, body.redirect_uri],
        );
        const [human] = await m.query(
          `SELECT u.id FROM users u JOIN identities i ON i.tenant_id=u.tenant_id AND i.id=u.identity_id JOIN identity_types t ON t.tenant_id=i.tenant_id AND t.key=i.kind WHERE u.tenant_id=$1 AND u.id=$2 AND t.category='person' AND platform_user_enabled($1,u.id) AND NOT EXISTS(SELECT 1 FROM oauth_clients c WHERE c.tenant_id=u.tenant_id AND c.user_id=u.id)`,
          [tenant, actor],
        );
        if (!client || !human)
          throw new BadRequestException('Client, redirect URI or human login is not eligible');
        this.validateResource(
          tenant,
          body.resource,
          client.dynamic_registration,
          !!client.public_mcp_client_id,
        );
        await m.query('DELETE FROM oauth_codes WHERE tenant_id=$1 AND expires_at<=now()', [tenant]);
        let sourceHash: string | null = null;
        if (impersonation) {
          const [source] = await m.query(
            `SELECT t.hash FROM auth_tokens t JOIN auth_tokens p ON p.hash=t.parent_hash AND p.tenant_id=t.tenant_id
             WHERE t.tenant_id=$1 AND t.hash=$2 AND t.user_id=$3 AND t.kind='session'
             AND t.oauth_client_id IS NULL AND t.impersonator_user_id IS NOT NULL AND t.expires_at>now()
             AND p.kind='session' AND p.oauth_client_id IS NULL AND p.impersonator_user_id IS NULL
             AND p.user_id=t.impersonator_user_id AND p.expires_at>now()
             AND platform_is_admin(t.tenant_id,t.impersonator_user_id)`,
            [tenant, hashToken(impersonation.slice(7)), actor],
          );
          if (!source) throw new UnauthorizedException('Impersonation expired or invalid');
          sourceHash = source.hash;
        }
        const code = randomBytes(32).toString('base64url');
        await m.query(
          `INSERT INTO oauth_codes(hash,tenant_id,client_id,user_id,redirect_uri,challenge,resource,impersonation_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '5 minutes')`,
          [
            hashToken(code),
            tenant,
            client.id,
            actor,
            body.redirect_uri,
            body.code_challenge,
            body.resource ?? null,
            sourceHash,
          ],
        );
        const redirect = new URL(body.redirect_uri);
        redirect.searchParams.set('code', code);
        if (body.state) redirect.searchParams.set('state', body.state);
        return { redirectUri: redirect.toString() };
      },
      actor,
    );
  }
  async token(
    tenant: string,
    body: OAuthTokenBody,
    authMethod = body.client_secret ? 'client_secret_post' : 'none',
  ) {
    const result = await this.context.run(
      tenant,
      undefined,
      async (m) => {
        const [client] = await m.query(
          `SELECT c.* FROM oauth_clients c LEFT JOIN users u ON u.tenant_id=c.tenant_id AND u.id=c.user_id LEFT JOIN identities i ON i.tenant_id=u.tenant_id AND i.id=u.identity_id WHERE c.tenant_id=$1 AND c.id=$2 AND c.enabled AND (c.dynamic_registration OR (u.enabled AND i.status='active')) FOR UPDATE OF c`,
          [tenant, body.client_id],
        );
        if (
          !client ||
          (client.dynamic_registration && client.token_endpoint_auth_method !== authMethod) ||
          (client.token_endpoint_auth_method === 'none'
            ? !!body.client_secret
            : !body.client_secret ||
              !timingSafeEqual(
                Buffer.from(client.secret_hash),
                Buffer.from(hashToken(body.client_secret)),
              ))
        )
          throw new UnauthorizedException('Invalid client credentials');
        this.validateResource(
          tenant,
          body.resource,
          client.dynamic_registration,
          !!client.public_mcp_client_id,
        );
        let user = client.user_id;
        let impersonation:
          | {
              hash: string;
              expires_at: Date;
              impersonator_user_id: string;
              impersonation_id: string;
            }
          | undefined;
        let family: string | null = null;
        let refreshExpiry: Date | null = null;
        if (body.grant_type === 'refresh_token') {
          if (!client.refresh_enabled || !client.authorization_code || !body.refresh_token)
            throw new BadRequestException('Invalid refresh grant');
          const [refresh] = await m.query(
            `SELECT user_id,refresh_family,refresh_used,expires_at FROM auth_tokens
            WHERE tenant_id=$1 AND oauth_client_id=$2 AND hash=$3 AND kind='oauth_refresh'
              AND resource=$4 AND expires_at>now() FOR UPDATE`,
            [tenant, client.id, hashToken(body.refresh_token), body.resource ?? null],
          );
          if (!refresh) throw new BadRequestException('Invalid refresh grant');
          if (refresh.refresh_used) {
            await m.query('DELETE FROM auth_tokens WHERE tenant_id=$1 AND refresh_family=$2', [
              tenant,
              refresh.refresh_family,
            ]);
            // Commit revocation before returning the protocol error; throwing here would roll it back.
            return { replay: true } as const;
          }
          await m.query('UPDATE auth_tokens SET refresh_used=true WHERE tenant_id=$1 AND hash=$2', [
            tenant,
            hashToken(body.refresh_token),
          ]);
          user = refresh.user_id;
          family = refresh.refresh_family;
          refreshExpiry = refresh.expires_at;
        }
        if (body.grant_type === 'client_credentials') {
          if (!client.client_credentials) throw new BadRequestException('Grant is disabled');
        } else if (body.grant_type === 'authorization_code') {
          if (
            !client.authorization_code ||
            !body.code ||
            !body.code_verifier ||
            !body.redirect_uri ||
            !client.redirect_uris.includes(body.redirect_uri)
          )
            throw new BadRequestException('Invalid authorization grant');
          const challenge = createHash('sha256').update(body.code_verifier).digest('base64url');
          const [code] = await m.query(
            `WITH consumed AS (DELETE FROM oauth_codes WHERE tenant_id=$1 AND client_id=$2 AND hash=$3 AND redirect_uri=$4 AND challenge=$5 AND resource IS NOT DISTINCT FROM $6::text AND expires_at>now() RETURNING user_id,impersonation_hash) SELECT * FROM consumed`,
            [
              tenant,
              client.id,
              hashToken(body.code),
              body.redirect_uri,
              challenge,
              body.resource ?? null,
            ],
          );
          if (!code) throw new BadRequestException('Invalid authorization grant');
          user = code.user_id;
          if (code.impersonation_hash) {
            [impersonation] = await m.query(
              `SELECT t.* FROM auth_tokens t JOIN auth_tokens p ON p.hash=t.parent_hash AND p.tenant_id=t.tenant_id
               WHERE t.tenant_id=$1 AND t.hash=$2 AND t.user_id=$3 AND t.kind='session'
               AND t.oauth_client_id IS NULL AND t.impersonator_user_id IS NOT NULL AND t.expires_at>now()
               AND p.kind='session' AND p.oauth_client_id IS NULL AND p.impersonator_user_id IS NULL
               AND p.user_id=t.impersonator_user_id AND p.expires_at>now()
               AND platform_is_admin(t.tenant_id,t.impersonator_user_id) FOR SHARE OF t,p`,
              [tenant, code.impersonation_hash, user],
            );
            if (!impersonation) throw new BadRequestException('Impersonation expired or invalid');
          }
          if (!impersonation && client.refresh_enabled && body.resource) family = randomUUID();
        }
        const [enabled] = await m.query('SELECT platform_user_enabled($1,$2) AS enabled', [
          tenant,
          user,
        ]);
        if (!enabled.enabled)
          throw new UnauthorizedException(
            'Platform account is disabled or has no provisioned permissions',
          );
        const refreshToken = family ? randomBytes(32).toString('base64url') : undefined;
        if (refreshToken) {
          await m.query(
            `INSERT INTO auth_tokens(hash,tenant_id,user_id,kind,expires_at,oauth_client_id,oauth_grant,resource,refresh_family)
            VALUES($1,$2,$3,'oauth_refresh',COALESCE($4::timestamptz,now()+interval '30 days'),$5,'authorization_code',$6,$7)`,
            [
              hashToken(refreshToken),
              tenant,
              user,
              refreshExpiry,
              client.id,
              body.resource,
              family,
            ],
          );
        }
        const token = randomBytes(32).toString('base64url');
        await m.query(
          `INSERT INTO auth_tokens(hash,tenant_id,user_id,kind,expires_at,oauth_client_id,oauth_grant,resource,refresh_family,impersonator_user_id,parent_hash,impersonation_id) VALUES($1,$2,$3,'session',LEAST(now()+interval '1 hour',$8::timestamptz),$4,$5,$6,$7,$9,$10,$11)`,
          [
            hashToken(token),
            tenant,
            user,
            client.id,
            body.grant_type === 'refresh_token' ? 'authorization_code' : body.grant_type,
            body.resource ?? null,
            family,
            impersonation?.expires_at ?? null,
            impersonation?.impersonator_user_id ?? null,
            impersonation?.hash ?? null,
            impersonation?.impersonation_id ?? null,
          ],
        );
        return {
          ...(refreshToken ? { refresh_token: refreshToken } : {}),
          access_token: token,
          token_type: 'Bearer',
          expires_in: impersonation
            ? Math.max(
                0,
                Math.floor((new Date(impersonation.expires_at).getTime() - Date.now()) / 1000),
              )
            : 3600,
          ...(body.resource ? { scope: 'identitybox' } : {}),
        };
      },
      'oauth:' + body.client_id,
    );
    if ('replay' in result) throw new BadRequestException('Invalid refresh grant');
    return result;
  }
}
