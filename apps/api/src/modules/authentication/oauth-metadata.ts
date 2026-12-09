import { ServiceUnavailableException } from '@nestjs/common';

export function oauthOrigin() {
  const value =
    process.env.APP_ORIGIN ??
    (process.env.NODE_ENV === 'development' ? 'http://localhost:5173' : '');
  if (!value) throw new ServiceUnavailableException('APP_ORIGIN is required for OAuth');
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    (url.protocol !== 'https:' &&
      !(
        process.env.NODE_ENV === 'development' &&
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      ))
  )
    throw new ServiceUnavailableException(
      'OAuth requires an HTTPS APP_ORIGIN (loopback HTTP is allowed in development)',
    );
  return url.origin;
}
export const mcpResource = (tenant: string) => `${oauthOrigin()}/mcp/${tenant}`;
export const oauthIssuer = (tenant: string) => `${oauthOrigin()}/auth/oauth/${tenant}`;
export const resourceMetadataUrl = (tenant: string) =>
  `${oauthOrigin()}/.well-known/oauth-protected-resource/mcp/${tenant}`;
