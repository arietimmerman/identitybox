import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { randomBytes } from 'node:crypto';
import { TenantContext } from '../../platform/database/tenant-context';
import { hashToken } from './auth.context';
import { OAuthClients, validateRedirectUris } from './oauth.service';
import { OAuthAuthorizeBody, OAuthRegistrationBody, OAuthTokenBody } from './oauth.dto';
import { oauthOrigin } from './oauth-metadata';

export const publicMcpResource = () => `${oauthOrigin()}/mcp`;
// The prefix is only a routing hint. The existing token/code checks authenticate the secret
// inside that tenant, with an exact resource, client, redirect URI and PKCE binding.
export function unpackMcpCredential(value: unknown) {
  const match =
    typeof value === 'string' &&
    /^([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/i.exec(
      value,
    );
  if (!match) throw new UnauthorizedException('Invalid MCP credential');
  return { tenant: match[1].toLowerCase(), secret: match[2] };
}
@Injectable()
export class PublicMcp {
  constructor(
    private readonly source: DataSource,
    private readonly context: TenantContext,
    private readonly clients: OAuthClients,
  ) {}
  async register(body: OAuthRegistrationBody) {
    validateRedirectUris(body.redirect_uris);
    if (
      !body.redirect_uris.length ||
      body.response_types?.length === 0 ||
      (body.grant_types && !body.grant_types.includes('authorization_code'))
    )
      throw new BadRequestException('A redirect URI and authorization code grant are required');
    const secret = randomBytes(32).toString('base64url');
    const method = body.token_endpoint_auth_method ?? 'client_secret_basic';
    const metadata = {
      client_name: body.client_name?.trim() || 'MCP client',
      redirect_uris: body.redirect_uris,
      token_endpoint_auth_method: method,
      grant_types: body.grant_types?.includes('refresh_token')
        ? ['authorization_code', 'refresh_token']
        : ['authorization_code'],
      response_types: ['code'],
      scope: 'identitybox',
    };
    const id = await this.source.transaction(async (m) => {
      await m.query("SELECT pg_advisory_xact_lock(hashtextextended('public-mcp-registration',0))");
      // Only unbound registrations expire; bound registrations support reconnection and refresh.
      await m.query(
        "DELETE FROM public_mcp_clients WHERE bound=false AND created_at < now()-interval '24 hours'",
      );
      const [{ n }] = await m.query('SELECT count(*)::int AS n FROM public_mcp_clients');
      if (n >= 10000) throw new BadRequestException('Registration limit reached');
      const [row] = await m.query(
        'INSERT INTO public_mcp_clients(metadata,secret_hash) VALUES($1,$2) RETURNING id',
        [JSON.stringify(metadata), hashToken(secret)],
      );
      return row.id;
    });
    return {
      ...metadata,
      client_id: id,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      ...(method === 'none' ? {} : { client_secret: secret, client_secret_expires_at: 0 }),
    };
  }
  async describe(body: OAuthAuthorizeBody) {
    const [client] = await this.source.query(
      "SELECT metadata FROM public_mcp_clients WHERE id=$1 AND (bound OR created_at > now()-interval '24 hours')",
      [body.client_id],
    );
    if (
      !client ||
      !client.metadata.redirect_uris.includes(body.redirect_uri) ||
      body.resource !== publicMcpResource()
    )
      throw new BadRequestException('Invalid client, redirect URI or resource');
    return {
      name: client.metadata.client_name,
      redirectUri: body.redirect_uri,
      resource: body.resource,
    };
  }
  async authorize(tenant: string, managerId: string, body: OAuthAuthorizeBody) {
    await this.describe(body);
    const { userId, clientId } = await this.context.run(
      tenant,
      undefined,
      async (m) => {
        const [owner] = await m.query(
          'SELECT user_id FROM managed_tenants WHERE manager_id=$1 AND tenant_id=$2',
          [managerId, tenant],
        );
        if (!owner) throw new UnauthorizedException('You do not manage this workspace');
        await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          'public-mcp:' + tenant + ':' + body.client_id,
        ]);
        const [registration] = await m.query(
          'WITH updated AS (UPDATE public_mcp_clients SET bound=true WHERE id=$1 RETURNING metadata,secret_hash) SELECT * FROM updated',
          [body.client_id],
        );
        if (!registration) throw new BadRequestException('Registration expired');
        const [existing] = await m.query(
          'SELECT id FROM oauth_clients WHERE tenant_id=$1 AND public_mcp_client_id=$2',
          [tenant, body.client_id],
        );
        let clientId = existing?.id;
        if (!clientId) {
          const metadata = registration.metadata;
          const [client] = await m.query(
            `INSERT INTO oauth_clients(tenant_id,name,secret_hash,client_credentials,authorization_code,redirect_uris,dynamic_registration,token_endpoint_auth_method,refresh_enabled,public_mcp_client_id)
          VALUES($1,$2,$3,false,true,$4,true,$5,$6,$7) RETURNING id`,
            [
              tenant,
              metadata.client_name,
              registration.secret_hash,
              JSON.stringify(metadata.redirect_uris),
              metadata.token_endpoint_auth_method,
              metadata.grant_types.includes('refresh_token'),
              body.client_id,
            ],
          );
          clientId = client.id;
        }
        return { userId: owner.user_id, clientId };
      },
      'manager:' + managerId,
    );
    const result = await this.clients.authorize(tenant, userId, { ...body, client_id: clientId });
    const url = new URL(result.redirectUri);
    url.searchParams.set('code', `${tenant}.${url.searchParams.get('code')}`);
    return { redirectUri: url.href };
  }
  async token(body: OAuthTokenBody, method: string) {
    if (
      !['authorization_code', 'refresh_token'].includes(body.grant_type) ||
      body.resource !== publicMcpResource()
    )
      throw new BadRequestException('Invalid grant or resource');
    const { tenant, secret } = unpackMcpCredential(
      body.grant_type === 'refresh_token' ? body.refresh_token : body.code,
    );
    const [client] = await this.context.run(tenant, undefined, (m) =>
      m.query('SELECT id FROM oauth_clients WHERE tenant_id=$1 AND public_mcp_client_id=$2', [
        tenant,
        body.client_id,
      ]),
    );
    if (!client) throw new UnauthorizedException('Invalid client');
    const result = await this.clients.token(
      tenant,
      {
        ...body,
        client_id: client.id,
        ...(body.grant_type === 'refresh_token' ? { refresh_token: secret } : { code: secret }),
      },
      method,
    );
    return {
      ...result,
      access_token: `${tenant}.${result.access_token}`,
      ...(result.refresh_token ? { refresh_token: `${tenant}.${result.refresh_token}` } : {}),
    };
  }
}
