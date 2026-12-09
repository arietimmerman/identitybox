import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { SourceAccount, InventoryBatch } from '../connector.types';
import { ApiConnector, encodedId, type ApiSession } from './api-connector';
import { account } from './http-source';

/** Shared normalization only. Providers own endpoints, pagination, authentication and writes. */
export abstract class DirectoryApiConnector extends ApiConnector {
  protected abstract users(
    session: ApiSession,
    sample?: boolean,
    username?: string,
  ): AsyncIterable<Record<string, any>>;
  protected abstract groups(session: ApiSession): AsyncIterable<Record<string, any>>;
  protected abstract members(
    session: ApiSession,
    group: string,
  ): AsyncIterable<{ id: string; membershipId?: string }>;
  protected abstract user(row: Record<string, any>): SourceAccount;
  protected group(row: Record<string, any>) {
    return {
      externalId: resourceId(row.id),
      name: requiredText(row.name),
      kind: 'group',
      attributes: row,
    };
  }
  protected async *read(sample: boolean, session: ApiSession): AsyncGenerator<InventoryBatch> {
    for await (const row of this.users(session, sample))
      yield { accounts: [this.user(row)], authorizations: [], memberships: [] };
    if (sample) return;
    for await (const row of this.groups(session)) {
      const group = this.group(row);
      yield { accounts: [], authorizations: [group], memberships: [] };
      for await (const member of this.members(session, group.externalId))
        yield {
          accounts: [],
          authorizations: [],
          memberships: [
            {
              account: resourceId(member.id),
              authorization: group.externalId,
              skipUnknownAccount: true,
            },
          ],
        };
    }
  }
  override get canFindAccount() {
    return this.manifest.actions.includes('create');
  }
  override get creationLookupAttribute() {
    return 'email';
  }
  override async findAccount(username: string) {
    requiredText(username);
    let found: string | null = null;
    for await (const row of this.users(await this.session(), false, username)) {
      const user = this.user(row);
      if (user.username.toLowerCase() !== username.toLowerCase()) continue;
      if (found !== null) throw new BadGatewayException('Provider account lookup is ambiguous');
      found = user.externalId;
    }
    return found;
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(accountId: string, groupId: string) {
    encodedId(accountId);
    encodedId(groupId);
    for await (const member of this.members(await this.session(), groupId))
      if (member.id === accountId) return true;
    return false;
  }
}
export function resourceId(value: unknown): string {
  if (typeof value === 'number' && !Number.isSafeInteger(value))
    throw new BadGatewayException('Unsafe provider resource ID');
  const result = typeof value === 'number' ? String(value) : value;
  if (
    typeof result !== 'string' ||
    !result.trim() ||
    result.length > 1024 ||
    /[\x00-\x1f]/.test(result)
  )
    throw new BadGatewayException('Invalid provider resource ID');
  return result;
}
export function requiredText(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 2000 ||
    /[\x00-\x1f]/.test(value)
  )
    throw new BadRequestException('A nonempty text value is required');
  return value;
}
export function booleanStatus(value: unknown): SourceAccount['status'] {
  if (value === true || value === 'true') return 'active';
  if (value === false || value === 'false') return 'disabled';
  if (value === undefined || value === null) return 'unknown';
  throw new BadGatewayException('Invalid provider account status');
}
export function providerEndpoint(value: string, host: RegExp, path: RegExp = /^\/?$/): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadRequestException('Invalid provider endpoint');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.port ||
    !host.test(url.hostname) ||
    !path.test(url.pathname)
  )
    throw new BadRequestException('Use the documented HTTPS provider endpoint');
  return url.href.replace(/\/$/, '');
}
export function pageLimit(page: number) {
  if (page > 100000) throw new BadGatewayException('Provider pagination limit reached');
}
export function nextLink(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const part = value.split(',').find((p) => /;\s*rel="?next"?(?:\s*;|\s*$)/i.test(p));
  if (!part) return undefined;
  const match = part.match(/^\s*<([^>]+)>/);
  if (!match) throw new BadGatewayException('Invalid provider pagination link');
  return match[1];
}
export function userAccount(
  row: Record<string, any>,
  id: unknown,
  username: unknown,
  status: SourceAccount['status'],
) {
  return account(row, resourceId(id), requiredText(username), status);
}
