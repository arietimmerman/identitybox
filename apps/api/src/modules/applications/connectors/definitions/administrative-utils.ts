import { externalUrl } from '../../../../platform/security/connector-network';
import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { InventoryBatch } from '../connector.types';
import { resourceId, requiredText, userAccount } from './directory-api';
import type { SourceAccount } from '../connector.types';

/** Normalization only. Callers own provider endpoints, scope and pagination. */
export function userBatch(
  row: Record<string, any>,
  id: unknown,
  username: unknown,
  status: SourceAccount['status'] = 'unknown',
): InventoryBatch {
  return {
    accounts: [userAccount(row, id, username, status)],
    authorizations: [],
    memberships: [],
  };
}
export function groupBatch(row: Record<string, any>, id: unknown, name: unknown): InventoryBatch {
  return {
    accounts: [],
    authorizations: [
      { externalId: resourceId(id), name: requiredText(name), kind: 'group', attributes: row },
    ],
    memberships: [],
  };
}
export function memberBatch(user: unknown, group: unknown): InventoryBatch {
  return {
    accounts: [],
    authorizations: [],
    memberships: [
      { account: resourceId(user), authorization: resourceId(group), skipUnknownAccount: true },
    ],
  };
}
export function integer(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw new BadGatewayException('Invalid provider pagination count');
  return value as number;
}
export function strings(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || !v))
    throw new BadGatewayException('Provider omitted complete membership evidence');
  return value;
}

/** Self-hosted products use deployment-specific HTTPS hosts and management ports. */
export function administrativeEndpoint(value: string): void {
  const url = externalUrl(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/?$/.test(url.pathname)
  )
    throw new BadRequestException(
      'Use the HTTPS management origin without a path, query or credentials',
    );
}
