import { Controller, Get, Param, ParseUUIDPipe, Header } from '@nestjs/common';
import { mcpResource, oauthIssuer, oauthOrigin } from './oauth-metadata';
@Controller('.well-known')
export class OAuthDiscoveryController {
  @Get('oauth-protected-resource/mcp')
  @Header('Cache-Control', 'no-store')
  publicResource() {
    return {
      resource: `${oauthOrigin()}/mcp`,
      authorization_servers: [`${oauthOrigin()}/auth/mcp`],
      scopes_supported: ['identitybox'],
      bearer_methods_supported: ['header'],
      resource_name: 'Limosa Identitybox MCP',
    };
  }
  @Get('oauth-authorization-server/auth/mcp')
  @Header('Cache-Control', 'no-store')
  publicIssuer() {
    const issuer = `${oauthOrigin()}/auth/mcp`;
    return {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      registration_endpoint: `${issuer}/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      scopes_supported: ['identitybox'],
    };
  }

  @Get('oauth-protected-resource/mcp/:tenant')
  @Header('Cache-Control', 'no-store')
  resource(@Param('tenant', ParseUUIDPipe) tenant: string) {
    return {
      resource: mcpResource(tenant),
      authorization_servers: [oauthIssuer(tenant)],
      scopes_supported: ['identitybox'],
      bearer_methods_supported: ['header'],
      resource_name: 'Identitybox MCP',
    };
  }
  @Get('oauth-authorization-server/auth/oauth/:tenant')
  @Header('Cache-Control', 'no-store')
  issuer(@Param('tenant', ParseUUIDPipe) tenant: string) {
    const issuer = oauthIssuer(tenant);
    return {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      registration_endpoint: `${issuer}/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      scopes_supported: ['identitybox'],
    };
  }
}
