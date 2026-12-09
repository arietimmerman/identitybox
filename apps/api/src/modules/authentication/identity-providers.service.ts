import { assertExternalExecution } from '../../platform/database/tenant-runtime';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import * as oidc from 'openid-client';
import { TenantContext } from '../../platform/database/tenant-context';
import {
  decryptSecret,
  encryptSecret,
  providerFetch,
  providerUrl,
} from '../../platform/security/oidc-security';
import { ProviderBody } from './identity-providers.dto';
import { Provider } from './identity-providers.types';

@Injectable()
export class IdentityProviders {
  constructor(private readonly context: TenantContext) {}
  async get(tenant: string, id: string): Promise<Provider> {
    return this.context.run(tenant, randomUUID(), async (manager) => {
      const [provider] = await manager.query(
        'SELECT * FROM identity_providers WHERE tenant_id=$1 AND id=$2',
        [tenant, id],
      );
      if (!provider) throw new NotFoundException('Identity provider not found');
      return provider;
    });
  }
  async configuration(provider: Provider) {
    await this.context.run(provider.tenant_id, undefined, async () =>
      assertExternalExecution(provider.tenant_id),
    );
    const secret = provider.secret_ciphertext
      ? decryptSecret(provider.secret_ciphertext, `${provider.tenant_id}:${provider.id}`)
      : undefined;
    const authentication =
      provider.auth_method === 'none'
        ? oidc.None()
        : provider.auth_method === 'client_secret_post'
          ? oidc.ClientSecretPost(secret!)
          : oidc.ClientSecretBasic(secret!);
    const issuer = providerUrl(provider.issuer);
    const config = await oidc.discovery(issuer, provider.client_id, undefined, authentication, {
      [oidc.customFetch]: (url, options) =>
        providerFetch(url, {
          ...options,
          body: options.body instanceof Uint8Array ? new Uint8Array(options.body) : options.body,
        }),
      execute: [
        ...(process.env.NODE_ENV === 'development' && process.env.OIDC_ALLOW_LOCALHOST === 'true'
          ? [oidc.allowInsecureRequests]
          : []),
        oidc.enableNonRepudiationChecks,
      ],
      timeout: 10,
    });
    const metadata = config.serverMetadata();
    if (
      metadata.issuer !== provider.issuer ||
      !metadata.authorization_endpoint ||
      !metadata.token_endpoint ||
      !metadata.jwks_uri
    )
      throw new BadRequestException(
        'Provider must publish matching OpenID Connect discovery metadata',
      );
    if (metadata.response_types_supported && !metadata.response_types_supported.includes('code'))
      throw new BadRequestException('Provider must support the authorization code flow');
    if (
      metadata.token_endpoint_auth_methods_supported &&
      !metadata.token_endpoint_auth_methods_supported.includes(provider.auth_method)
    )
      throw new BadRequestException(
        'Provider does not support the selected client authentication method',
      );
    for (const endpoint of [
      metadata.authorization_endpoint,
      metadata.token_endpoint,
      metadata.jwks_uri,
    ])
      providerUrl(endpoint);
    return config;
  }
  publicView(provider: Provider) {
    return {
      id: provider.id,
      name: provider.name,
      issuer: provider.issuer,
      clientId: provider.client_id,
      hasSecret: !!provider.secret_ciphertext,
      authMethod: provider.auth_method,
      scopes: provider.scopes,
      enabled: provider.enabled,
      allowSignup: provider.allow_signup,
    };
  }
  async save(tenant: string, user: string, body: ProviderBody, existingId?: string) {
    const issuer = providerUrl(body.issuer.trim()).href.replace(/\/$/, '');
    // Preserve a trailing slash when it is explicitly part of the issuer identifier.
    const exactIssuer = body.issuer.trim().endsWith('/') ? `${issuer}/` : issuer;
    if (new URL(exactIssuer).search)
      throw new BadRequestException('Issuer URL cannot contain a query');
    if (!body.scopes.split(/\s+/).includes('openid'))
      throw new BadRequestException('Scopes must include openid');
    const existing = existingId ? await this.get(tenant, existingId) : undefined;
    if (
      existing &&
      (existing.issuer !== exactIssuer || existing.client_id !== body.clientId.trim())
    )
      throw new ConflictException('Create a new provider to change its issuer or client ID');
    const id = existingId ?? randomUUID();
    const secret =
      body.authMethod === 'none'
        ? null
        : body.clientSecret
          ? encryptSecret(body.clientSecret, `${tenant}:${id}`)
          : (existing?.secret_ciphertext ?? null);
    if (body.authMethod !== 'none' && !secret)
      throw new BadRequestException('A client secret is required for this authentication method');
    const provider: Provider = {
      id,
      tenant_id: tenant,
      name: body.name,
      issuer: exactIssuer,
      client_id: body.clientId.trim(),
      secret_ciphertext: secret,
      auth_method: body.authMethod,
      scopes: body.scopes.trim(),
      enabled: body.enabled,
      allow_signup: body.allowSignup,
      version: existing?.version ?? 1,
    };
    if (!provider.client_id) throw new BadRequestException('Client ID is required');
    if (provider.enabled) {
      try {
        await this.configuration(provider);
      } catch {
        throw new BadRequestException(
          'Unable to validate provider discovery. Check the issuer URL, HTTPS access, and OpenID Connect metadata.',
        );
      }
    }
    return this.context.run(
      tenant,
      randomUUID(),
      async (manager) => {
        const values = [
          tenant,
          id,
          provider.name,
          provider.issuer,
          provider.client_id,
          secret,
          provider.auth_method,
          provider.scopes,
          provider.enabled,
          provider.allow_signup,
        ];
        if (existing) {
          const rows = await manager.query(
            `UPDATE identity_providers SET name=$3, issuer=$4, client_id=$5, secret_ciphertext=$6, auth_method=$7, scopes=$8, enabled=$9, allow_signup=$10 WHERE tenant_id=$1 AND id=$2 AND version=$11 RETURNING id`,
            [...values, existing.version],
          );
          if (!rows[1]) throw new ConflictException('Provider changed; reload before saving');
        } else
          await manager.query(
            `INSERT INTO identity_providers (tenant_id,id,name,issuer,client_id,secret_ciphertext,auth_method,scopes,enabled,allow_signup) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            values,
          );
        return this.publicView(provider);
      },
      user,
    );
  }
}
