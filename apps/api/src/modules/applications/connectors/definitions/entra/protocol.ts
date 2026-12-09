import { externalFetch } from '../../../../../platform/security/connector-network';
import { EntraConnectionError } from './connection-error';
import { BadGatewayException, ForbiddenException } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { objectTypes } from '../../../../../contracts/application-object-types';
import { object } from '../../configuration.validation';
import { AggregationSelection, InventoryBatch } from '../../connector.types';
import type { EntraConfig } from './configuration';

export const GRAPH = 'https://graph.microsoft.com';

export function graphUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadGatewayException('Graph returned an invalid pagination URL');
  }
  if (
    url.origin !== GRAPH ||
    !url.pathname.startsWith('/v1.0/') ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new BadGatewayException('Graph returned an invalid pagination URL');
  return url;
}

// Inject transport for deterministic tests; production URLs are fixed Microsoft hosts.
export async function* entraSnapshot(
  config: EntraConfig,
  secret: string,
  transport: typeof fetch = externalFetch,
  sample = false,
  selection: AggregationSelection = {},
): AsyncGenerator<InventoryBatch> {
  const signal = AbortSignal.timeout(60 * 60 * 1000);
  let requests = 0;
  let responseBytes = 0;
  async function request(url: string, init: RequestInit): Promise<unknown> {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (++requests > 2000000)
        throw new BadGatewayException('Graph request limit reached; use a smaller source');
      let response: Response;
      try {
        response = await transport(url, {
          ...init,
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
        });
      } catch (error) {
        if (error instanceof EntraConnectionError || error instanceof ForbiddenException)
          throw error;
        throw new BadGatewayException('Microsoft Graph connection failed or timed out');
      }
      if ([429, 503, 504].includes(response.status) && attempt < 3) {
        const retry = response.headers.get('retry-after');
        const seconds =
          retry === null
            ? 2 ** attempt
            : /^\d+$/.test(retry)
              ? Number(retry)
              : Math.max(0, (Date.parse(retry) - Date.now()) / 1000);
        await response.body?.cancel();
        if (!Number.isFinite(seconds) || seconds > 30)
          throw new BadGatewayException(
            'Microsoft Graph is throttling requests; retry aggregation later',
          );
        try {
          await delay(seconds * 1000, undefined, { signal });
        } catch {
          throw new BadGatewayException('Graph aggregation timed out');
        }
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new BadGatewayException(
          `Microsoft request failed (HTTP ${response.status}); check credentials and application permissions`,
        );
      }
      // Bound each response rather than buffering an unbounded upstream body.
      const reader = response.body?.getReader();
      if (!reader) throw new BadGatewayException('Empty Microsoft response');
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.length;
          responseBytes += value.length;
          if (size > 10 * 1024 * 1024) {
            await reader.cancel();
            throw new Error();
          }
          chunks.push(value);
        }
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        throw new BadGatewayException('Invalid or oversized Microsoft response');
      }
    }
    throw new BadGatewayException('Graph retries exhausted');
  }
  const token = await request(
    `https://login.microsoftonline.com/${config.directoryId}/oauth2/v2.0/token`,
    {
      method: 'POST',
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: secret,
        scope: `${GRAPH}/.default`,
        grant_type: 'client_credentials',
      }),
    },
  );
  if (!object(token) || typeof token.access_token !== 'string' || !token.access_token)
    throw new BadGatewayException('Microsoft did not return an access token');
  const accessToken = token.access_token;
  type GraphRecord = Record<string, unknown> & { id: string };
  const record = (value: unknown): value is GraphRecord =>
    object(value) && typeof value.id === 'string' && !!value.id.trim();
  async function* collection(path: string): AsyncGenerator<GraphRecord> {
    let next: string | undefined = `${GRAPH}/v1.0/${path}`;
    const seen = new Set<string>(),
      pathname = graphUrl(next).pathname;
    while (next) {
      const page = graphUrl(next);
      if (page.pathname !== pathname)
        throw new BadGatewayException('Graph pagination changed collection');
      if (seen.has(page.href)) throw new BadGatewayException('Repeated Graph pagination URL');
      seen.add(page.href);
      if (seen.size > 1024) seen.delete(seen.values().next().value!);
      const body = await request(page.href, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!object(body) || !Array.isArray(body.value) || !body.value.every(record))
        throw new BadGatewayException('Invalid Graph collection');
      yield* (sample ? body.value.slice(0, 100) : body.value) as GraphRecord[];
      if (sample) return;
      const link = body['@odata.nextLink'];
      if (link !== undefined && (typeof link !== 'string' || !link.trim()))
        throw new BadGatewayException('Invalid Graph pagination URL');
      next = link;
    }
  }
  const select = (required: string[], extra: string[]) =>
    encodeURIComponent([...new Set([...required, ...extra])].join(','));
  const types = objectTypes(config);
  const principalType = types.accounts.find((t) => t.collection === 'entra-service-principals');
  const roleType = types.entitlements.find((t) => t.collection === 'entra-directory-roles');
  const licenseType = types.entitlements.find((t) => t.collection === 'entra-licenses');
  function name(value: unknown, fallback: string): string {
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value !== 'string' || !value.trim())
      throw new BadGatewayException('Invalid Graph name');
    return value;
  }
  function* licenses(user: GraphRecord): Generator<InventoryBatch> {
    if (sample || !licenseType) return;
    if (!Array.isArray(user.assignedLicenses))
      throw new BadGatewayException('Missing assigned license inventory');
    for (const license of user.assignedLicenses) {
      if (!object(license) || typeof license.skuId !== 'string' || !license.skuId.trim())
        throw new BadGatewayException('Unknown or invalid assigned license');
      yield {
        accounts: [],
        authorizations: [],
        memberships: [
          { account: user.id, authorization: license.skuId, entitlementType: licenseType.key },
        ],
      };
    }
  }
  if (!selection.skipAccounts)
    for await (const user of collection(
      `users?$select=${select(['id', 'userPrincipalName', 'displayName', 'mail', 'accountEnabled', ...(licenseType ? ['assignedLicenses'] : [])], config.userProperties)}`,
    )) {
      if (
        user.accountEnabled !== undefined &&
        user.accountEnabled !== null &&
        typeof user.accountEnabled !== 'boolean'
      )
        throw new BadGatewayException('Invalid Graph account status');
      yield {
        accounts: [
          {
            externalId: user.id,
            username: name(user.userPrincipalName, user.id),
            status:
              user.accountEnabled === true
                ? 'active'
                : user.accountEnabled === false
                  ? 'disabled'
                  : 'unknown',
            attributes: user,
          },
        ],
        authorizations: [],
        memberships: [],
      };
      yield* licenses(user);
    }
  if (!sample && licenseType && selection.skipAccounts) {
    if (!selection.accounts)
      throw new BadGatewayException(
        'Overridden account collection requires a staged inventory reader',
      );
    for await (const accounts of selection.accounts())
      for (const account of accounts)
        if ((account.accountType ?? 'user') === 'user')
          yield* licenses({ ...account.attributes, id: account.externalId });
  }
  if (!sample && !selection.skipEntitlements)
    for await (const group of collection(
      `groups?$select=${select(['id', 'displayName', 'description', 'visibility'], config.groupProperties)}`,
    )) {
      yield {
        accounts: [],
        authorizations: [
          {
            externalId: group.id,
            name: name(group.displayName, group.id),
            kind: 'group',
            attributes: group,
          },
        ],
        memberships: [],
      };
      for await (const member of collection(
        `groups/${encodeURIComponent(group.id)}/members?$select=id`,
      ))
        yield {
          accounts: [],
          authorizations: [],
          memberships: [{ account: member.id, authorization: group.id, skipUnknownAccount: true }],
        };
    }
  if (principalType)
    for await (const principal of collection(
      'servicePrincipals?$select=id,appId,displayName,accountEnabled',
    )) {
      if (principal.accountEnabled !== undefined && typeof principal.accountEnabled !== 'boolean')
        throw new BadGatewayException('Invalid service principal status');
      yield {
        accounts: [
          {
            accountType: principalType.key,
            externalId: principal.id,
            username: name(principal.displayName, principal.id),
            status:
              principal.accountEnabled === true
                ? 'active'
                : principal.accountEnabled === false
                  ? 'disabled'
                  : 'unknown',
            attributes: principal,
          },
        ],
        authorizations: [],
        memberships: [],
      };
      if (!sample)
        for await (const group of collection(
          `servicePrincipals/${encodeURIComponent(principal.id)}/memberOf?$select=id`,
        ))
          yield {
            accounts: [],
            authorizations: [],
            memberships: [
              {
                account: principal.id,
                accountType: principalType.key,
                authorization: group.id,
                skipUnknownAuthorization: true,
              },
            ],
          };
    }
  if (!sample && roleType)
    for await (const role of collection('directoryRoles?$select=id,displayName,description')) {
      yield {
        accounts: [],
        authorizations: [
          {
            externalId: role.id,
            name: name(role.displayName, role.id),
            kind: roleType.key,
            attributes: role,
          },
        ],
        memberships: [],
      };
      for await (const member of collection(
        `directoryRoles/${encodeURIComponent(role.id)}/members?$select=id`,
      ))
        yield {
          accounts: [],
          authorizations: [],
          memberships: [
            {
              account: member.id,
              inferAccountType: true,
              skipUnknownAccount: true,
              authorization: role.id,
              entitlementType: roleType.key,
            },
          ],
        };
    }
  if (!sample && licenseType)
    for await (const license of collection('subscribedSkus')) {
      if (typeof license.skuId !== 'string' || !license.skuId.trim())
        throw new BadGatewayException('Invalid license SKU');
      yield {
        accounts: [],
        authorizations: [
          {
            externalId: license.skuId,
            name: name(license.skuPartNumber, license.skuId),
            kind: licenseType.key,
            attributes: license,
          },
        ],
        memberships: [],
      };
    }
}

export async function entraProvision(
  config: EntraConfig,
  secret: string,
  action: string,
  externalId: string | null,
  attributes: Record<string, unknown>,
  entitlementId?: string,
  transport: typeof fetch = externalFetch,
  beforeSend?: () => Promise<void>,
): Promise<Record<string, unknown> | null> {
  const tokenResponse = await transport(
    `https://login.microsoftonline.com/${config.directoryId}/oauth2/v2.0/token`,
    {
      method: 'POST',
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: secret,
        scope: `${GRAPH}/.default`,
        grant_type: 'client_credentials',
      }),
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    },
  );
  if (!tokenResponse.ok)
    throw new BadGatewayException(`Microsoft token request failed (HTTP ${tokenResponse.status})`);
  const token = (await tokenResponse.json()) as Record<string, unknown>;
  if (typeof token.access_token !== 'string' || !token.access_token)
    throw new BadGatewayException('Microsoft did not return an access token');
  const headers = {
    Authorization: `Bearer ${token.access_token}`,
    'Content-Type': 'application/json',
  };
  const base = `${GRAPH}/v1.0`;
  let url: string, method: string, body: unknown;
  if (action === 'assign' || action === 'unassign') {
    if (!externalId || !entitlementId)
      throw new BadGatewayException('Account and entitlement IDs are required');
    const membershipUrl = `${base}/groups/${encodeURIComponent(entitlementId)}/members/${encodeURIComponent(externalId)}/$ref`;
    if (action === 'assign') {
      if (await entraMembership(config, secret, externalId, entitlementId, transport)) return null;
    }
    url =
      action === 'assign'
        ? `${base}/groups/${encodeURIComponent(entitlementId)}/members/$ref`
        : membershipUrl;
    method = action === 'assign' ? 'POST' : 'DELETE';
    body =
      action === 'assign'
        ? { '@odata.id': `${base}/directoryObjects/${encodeURIComponent(externalId)}` }
        : undefined;
  } else {
    if (action !== 'create' && !externalId) throw new BadGatewayException('Account ID is required');
    const path = externalId ? `/users/${encodeURIComponent(externalId)}` : '/users';
    method = action === 'create' ? 'POST' : action === 'delete' ? 'DELETE' : 'PATCH';
    url = base + path;
    body =
      action === 'enable'
        ? { ...attributes, accountEnabled: true }
        : action === 'disable'
          ? { ...attributes, accountEnabled: false }
          : action === 'delete'
            ? undefined
            : action === 'create'
              ? { accountEnabled: true, ...attributes }
              : attributes;
  }
  let response: Response;
  await beforeSend?.();
  try {
    response = await transport(url, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
  } catch (error) {
    if (error instanceof EntraConnectionError || error instanceof ForbiddenException) throw error;
    throw new BadGatewayException('Microsoft Graph provisioning request failed or timed out');
  }
  if (
    !response.ok &&
    !(action === 'delete' && response.status === 404) &&
    !(action === 'unassign' && response.status === 404)
  ) {
    await response.body?.cancel();
    throw new BadGatewayException(
      `Microsoft Graph provisioning failed (HTTP ${response.status}); check write permissions and policy attributes`,
    );
  }
  if (response.status === 204 || action === 'delete' || action === 'unassign') return null;
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    throw new BadGatewayException('Microsoft Graph returned an invalid provisioning response');
  }
}

// A separate read is evidence of membership; a successful write alone is not.
export async function entraMembership(
  config: EntraConfig,
  secret: string,
  accountId: string,
  entitlementId: string,
  transport: typeof fetch = externalFetch,
): Promise<boolean> {
  const response = await transport(
    `https://login.microsoftonline.com/${config.directoryId}/oauth2/v2.0/token`,
    {
      method: 'POST',
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: secret,
        scope: `${GRAPH}/.default`,
        grant_type: 'client_credentials',
      }),
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    },
  );
  if (!response.ok) {
    await response.body?.cancel();
    throw new BadGatewayException('Microsoft authentication failed during verification');
  }
  const token = (await response.json()) as Record<string, unknown>;
  if (typeof token.access_token !== 'string' || !token.access_token)
    throw new BadGatewayException('Microsoft did not return an access token');
  const path = `/v1.0/groups/${encodeURIComponent(entitlementId)}/members`;
  let next: string | undefined = `${GRAPH}${path}?$select=id&$top=999`;
  const seen = new Set<string>();
  let count = 0;
  while (next) {
    const url = graphUrl(next);
    if (url.pathname !== path || seen.has(url.href) || seen.size >= 100)
      throw new BadGatewayException('Invalid or excessive membership pagination');
    seen.add(url.href);
    const result = await transport(url.href, {
      headers: { Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    });
    if (!result.ok) {
      await result.body?.cancel();
      throw new BadGatewayException(
        `Microsoft membership verification failed (HTTP ${result.status})`,
      );
    }
    const body = await boundedGraphJson(result);
    if (!Array.isArray(body.value) || body.value.some((v: any) => !v || typeof v.id !== 'string'))
      throw new BadGatewayException('Invalid membership response');
    count += body.value.length;
    if (count > 20000)
      throw new BadGatewayException('Membership verification exceeds connector limits');
    if (body.value.some((v: any) => v.id === accountId)) return true;
    const link = body['@odata.nextLink'];
    if (link !== undefined && (typeof link !== 'string' || !link))
      throw new BadGatewayException('Invalid membership pagination');
    next = link as string | undefined;
  }
  return false;
}

export async function boundedGraphJson(response: Response): Promise<Record<string, unknown>> {
  const reader = response.body?.getReader();
  if (!reader) throw new BadGatewayException('Empty Microsoft response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 10 * 1024 * 1024) {
        await reader.cancel();
        throw new Error();
      }
      chunks.push(value);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!object(value)) throw new Error();
    return value;
  } catch {
    throw new BadGatewayException('Invalid or oversized Microsoft response');
  }
}

export async function entraFindUser(
  config: EntraConfig,
  secret: string,
  username: string,
  transport: typeof fetch = externalFetch,
): Promise<string | null> {
  const response = await transport(
    `https://login.microsoftonline.com/${config.directoryId}/oauth2/v2.0/token`,
    {
      method: 'POST',
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: secret,
        scope: `${GRAPH}/.default`,
        grant_type: 'client_credentials',
      }),
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    },
  );
  if (!response.ok) {
    await response.body?.cancel();
    throw new BadGatewayException('Microsoft authentication failed');
  }
  const token = await boundedGraphJson(response);
  if (typeof token.access_token !== 'string' || !token.access_token)
    throw new BadGatewayException('Microsoft did not return an access token');
  const result = await transport(`${GRAPH}/v1.0/users/${encodeURIComponent(username)}?$select=id`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
    signal: AbortSignal.timeout(30000),
    redirect: 'error',
  });
  if (result.status === 404) {
    await result.body?.cancel();
    return null;
  }
  if (!result.ok) {
    await result.body?.cancel();
    throw new BadGatewayException('Unable to check existing Microsoft account');
  }
  const user = await boundedGraphJson(result);
  if (typeof user.id !== 'string' || !user.id)
    throw new BadGatewayException('Invalid Microsoft account');
  return user.id;
}
