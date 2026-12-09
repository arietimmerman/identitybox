import { ConnectorConnectionError } from '../../../platform/security/connector-error';
import { BadGatewayException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { externalFetch } from '../../../platform/security/connector-network';
import { RemoteConnection, remoteUrl, object } from './remote-config';

export type HttpRequest = {
  path: string;
  method: string;
  headers?: Record<string, string>;
  body?: unknown;
};

export type HttpResult = { status: number; headers: Record<string, string>; body: unknown };

export type RemoteAuthentication = { requiresCredential: boolean };

/** Credentials are attached only to this separately validated token destination. */
export async function oauthToken(
  config: RemoteConnection,
  secret: string,
  transport: typeof fetch = externalFetch,
  signal?: AbortSignal,
  authentication?: RemoteAuthentication,
): Promise<string> {
  const oauth = config.oauth2;
  if (!oauth || (!secret && (authentication?.requiresCredential ?? true)))
    throw new BadRequestException('Configure OAuth client credentials');
  const tokenUrl = new URL(oauth.tokenUrl);
  const result = await remoteRequest(
    {
      baseUrl: tokenUrl.origin + tokenUrl.pathname.slice(0, tokenUrl.pathname.lastIndexOf('/') + 1),
      auth: 'none',
    },
    '',
    {
      path: tokenUrl.pathname.slice(tokenUrl.pathname.lastIndexOf('/') + 1) || '.',
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: oauth.clientId,
        client_secret: secret,
        scope: oauth.scope,
      }).toString(),
    },
    transport,
    signal,
  );
  successful(result);
  if (
    !object(result.body) ||
    typeof result.body.access_token !== 'string' ||
    !result.body.access_token ||
    /[\r\n]/.test(result.body.access_token)
  )
    throw new BadGatewayException('Provider did not return a valid access token');
  return result.body.access_token;
}

export async function remoteRequest(
  config: RemoteConnection,
  secret: string,
  request: HttpRequest,
  transport: typeof fetch = externalFetch,
  signal?: AbortSignal,
  beforeSend?: () => Promise<void>,
  authentication?: RemoteAuthentication,
): Promise<HttpResult> {
  const url = remoteUrl(config.baseUrl, request.path);
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method))
    throw new BadRequestException('Invalid request method');
  const headers = new Headers({ Accept: 'application/json', 'Content-Type': 'application/json' });
  if (
    request.headers !== undefined &&
    (!request.headers ||
      typeof request.headers !== 'object' ||
      Array.isArray(request.headers) ||
      Object.keys(request.headers).length > 30)
  )
    throw new BadRequestException('Invalid request headers');
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    if (
      !/^[a-z0-9-]+$/i.test(name) ||
      /^(host|authorization|cookie|connection|content-length|transfer-encoding|proxy-.*|sec-.*)$/i.test(
        name,
      ) ||
      typeof value !== 'string' ||
      value.length > 4000 ||
      /[\r\n]/.test(value)
    )
      throw new BadRequestException('Invalid or reserved request header');
    headers.set(name, value);
  }
  if (config.auth !== 'none' && !secret && (authentication?.requiresCredential ?? true))
    throw new BadRequestException('Configure the application credential');
  if (config.auth === 'bearer') headers.set('Authorization', `Bearer ${secret}`);
  if (config.auth === 'basic')
    headers.set(
      'Authorization',
      `Basic ${Buffer.from(`${config.username}:${secret}`).toString('base64')}`,
    );
  if (config.auth === 'oauth2')
    headers.set(
      'Authorization',
      `Bearer ${await oauthToken(config, secret, transport, signal, authentication)}`,
    );
  const body =
    request.body === undefined
      ? undefined
      : typeof request.body === 'string'
        ? request.body
        : JSON.stringify(request.body);
  if (body && Buffer.byteLength(body) > 256 * 1024)
    throw new BadRequestException('Request exceeds 256 KiB');
  if (request.method === 'GET' && body !== undefined)
    throw new BadRequestException('GET requests cannot have a body');
  await beforeSend?.();
  try {
    const response = await transport(url.href, {
      method: request.method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]),
    });
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader)
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 1024 * 1024) {
          await reader.cancel();
          throw new Error();
        }
        chunks.push(value);
      }
    const text = Buffer.concat(chunks).toString('utf8');
    let result: unknown = null;
    if (text) {
      try {
        result = JSON.parse(text);
      } catch {
        result = text;
      }
    }
    return {
      status: response.status,
      headers: Object.fromEntries(
        [...response.headers].filter(([name]) => !['set-cookie', 'authorization'].includes(name)),
      ),
      body: result,
    };
  } catch (error) {
    if (error instanceof ConnectorConnectionError || error instanceof ForbiddenException)
      throw error;
    throw new BadGatewayException(
      'Application request failed, timed out, or exceeded the response limit',
    );
  }
}

export function successful(result: HttpResult, missingOkay = false) {
  if ((result.status < 200 || result.status >= 300) && !(missingOkay && result.status === 404))
    throw new BadGatewayException(`Application request failed (HTTP ${result.status})`);
}
