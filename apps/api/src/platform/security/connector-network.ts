import { BadRequestException } from '@nestjs/common';
import ipaddr from 'ipaddr.js';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { LookupFunction } from 'node:net';
import { Agent, fetch as httpFetch } from 'undici';

const normalized = (address: string) => ipaddr.process(address).toNormalizedString();

// Only the explicitly selected local development runtime relaxes destination policy.
export const localConnectorNetwork = () => process.env.NODE_ENV === 'development';
export function externalAddress(address: string): boolean {
  try {
    if (localConnectorNetwork()) return !!ipaddr.process(address);
    const parsed = ipaddr.process(address);
    if (parsed.range() !== 'unicast') return false;
    return !Object.values(networkInterfaces())
      .flat()
      .some((entry) => entry && normalized(entry.address) === normalized(address));
  } catch {
    return false;
  }
}

export function externalUrl(value: string, protocol = 'https:'): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadRequestException('Enter a public external URL');
  }
  if (localConnectorNetwork()) {
    if (
      ![protocol, ...(protocol === 'https:' ? ['http:'] : [])].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.hash
    )
      throw new BadRequestException('Enter a valid connector URL');
    return url;
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ownHosts = [process.env.APP_ORIGIN, process.env.PUBLIC_ORIGIN]
    .filter(Boolean)
    .map((origin) => new URL(origin!).hostname);
  if (
    url.protocol !== protocol ||
    url.username ||
    url.password ||
    url.hash ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    ownHosts.includes(url.hostname) ||
    (isIP(host) && (protocol === 'ldaps:' || !externalAddress(host)))
  )
    throw new BadRequestException(
      `Connections must use public ${protocol === 'ldaps:' ? 'LDAPS' : 'HTTPS'} destinations on external systems`,
    );
  return url;
}

/** Resolve and validate at socket creation, never a preflight followed by a second DNS lookup. */
export const externalLookup: LookupFunction = (hostname, options, callback) => {
  void (async () => {
    const addresses = await lookup(hostname, { all: true });
    if (localConnectorNetwork()) {
      if (!addresses.length) throw new Error('Connection destination did not resolve');
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
      return;
    }
    const ownAddresses = new Set<string>();
    for (const origin of [process.env.APP_ORIGIN, process.env.PUBLIC_ORIGIN]) {
      if (!origin) continue;
      for (const entry of await lookup(new URL(origin).hostname.replace(/^\[|\]$/g, ''), {
        all: true,
      }))
        ownAddresses.add(normalized(entry.address));
    }
    if (
      !addresses.length ||
      addresses.some(
        ({ address }) => !externalAddress(address) || ownAddresses.has(normalized(address)),
      )
    )
      throw new Error('Connection destination is not an external public system');
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  })().catch((error: Error) => callback(error, '', 4));
};

const dispatcher = new Agent({
  connect: { lookup: externalLookup },
  headersTimeout: 10000,
  bodyTimeout: 10000,
  maxResponseSize: 1024 * 1024,
});

export const externalFetch: typeof fetch = async (input, init) => {
  const url = externalUrl(input instanceof Request ? input.url : String(input));
  // Literal IPs bypass DNS lookup; validate them against public deployment addresses too.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host))
    await new Promise<void>((resolve, reject) =>
      externalLookup(host, {}, (error) => (error ? reject(error) : resolve())),
    );
  return (await httpFetch(url, {
    ...init,
    dispatcher,
    redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(10000), ...(init?.signal ? [init.signal] : [])]),
  } as Parameters<typeof httpFetch>[1])) as unknown as Response;
};
