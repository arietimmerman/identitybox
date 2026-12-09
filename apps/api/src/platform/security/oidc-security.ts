import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import ipaddr from 'ipaddr.js';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns';
import { isIP } from 'node:net';
import { Agent, fetch as httpFetch } from 'undici';

export const localTesting = () =>
  process.env.NODE_ENV === 'development' && process.env.OIDC_ALLOW_LOCALHOST === 'true';

export function permittedAddress(address: string): boolean {
  const parsed = ipaddr.process(address);
  return parsed.range() === 'unicast' || (localTesting() && parsed.range() === 'loopback');
}

export function providerUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadRequestException('Enter a valid provider URL');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const local =
    localTesting() &&
    (host === 'localhost' || (isIP(host) && ipaddr.process(host).range() === 'loopback'));
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.hash ||
    (isIP(host) && !permittedAddress(host))
  ) {
    throw new BadRequestException('Identity providers must use public HTTPS URLs');
  }
  return url;
}

// Validate the actual address used for each connection, preventing DNS rebinding.
export const dispatcher = new Agent({
  connect: {
    lookup(hostname, options, callback) {
      lookup(hostname, { all: true }, (error, addresses) => {
        if (error) return callback(error, '', 4);
        if (!addresses.length || addresses.some((item) => !permittedAddress(item.address)))
          return callback(new Error('Provider resolved to a private address'), '', 4);
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      });
    },
  },
  headersTimeout: 10000,
  bodyTimeout: 10000,
  maxResponseSize: 1024 * 1024,
});

export const providerFetch: typeof fetch = async (input, init) => {
  const url = providerUrl(input instanceof Request ? input.url : String(input));
  // Never forward client credentials through redirects from provider endpoints.
  return (await httpFetch(url, {
    ...init,
    redirect: 'error',
    dispatcher,
    signal: AbortSignal.any([AbortSignal.timeout(10000), ...(init?.signal ? [init.signal] : [])]),
  } as Parameters<typeof httpFetch>[1])) as unknown as Response;
};

export function encryptionKey() {
  const key = Buffer.from(process.env.OIDC_ENCRYPTION_KEY ?? '', 'base64');
  if (key.length !== 32)
    throw new ServiceUnavailableException(
      'Configure OIDC_ENCRYPTION_KEY with a base64-encoded 32-byte key before saving client secrets',
    );
  return key;
}

export function encryptSecret(secret: string, binding: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(binding));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64url')).join('.');
}

export function decryptSecret(value: string, binding: string) {
  const [iv, tag, encrypted] = value.split('.').map((part) => Buffer.from(part, 'base64url'));
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(binding));
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(encrypted), cipher.final()]).toString('utf8');
}

export function callbackUrl(tenant: string) {
  const origin = new URL(
    process.env.APP_ORIGIN ??
      (process.env.NODE_ENV === 'development' ? 'http://localhost:5173' : ''),
  );
  if (
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash ||
    (process.env.NODE_ENV !== 'development' && origin.protocol !== 'https:')
  )
    throw new ServiceUnavailableException(
      'APP_ORIGIN must be the public HTTPS origin without a path',
    );
  return `${origin.origin}/${tenant}/login/oidc/callback`;
}
