import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Account, AccountAuthorization } from './account.entities';
import { Application } from './application.entity';
import { Authorization } from './entitlement.entities';

const columns = {
  accounts: [
    'id',
    'externalId',
    'username',
    'accountType',
    'kind',
    'status',
    'identityId',
    'lastObservedAt',
    'attributes',
  ],
  entitlements: [
    'id',
    'externalId',
    'name',
    'kind',
    'description',
    'status',
    'privileged',
    'ownerIdentityId',
    'ownerWorkgroupId',
    'attributes',
  ],
  memberships: [
    'id',
    'accountId',
    'accountExternalId',
    'accountType',
    'username',
    'authorizationId',
    'entitlementExternalId',
    'entitlementType',
    'entitlementName',
    'source',
    'observedAt',
  ],
} as const;

export type InventoryExportKind = keyof typeof columns;
export const INVENTORY_EXPORT_BATCH_SIZE = 500;

/** Quote every cell and neutralize spreadsheet formulas, including leading whitespace. */
export function inventoryCsvCell(value: unknown): string {
  let text =
    value == null
      ? ''
      : value instanceof Date
        ? value.toISOString()
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value);
  if (/^\s*[=+\-@]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

/** Each call runs inside the caller's tenant transaction and returns one bounded batch. */
export async function exportInventoryPage(
  m: EntityManager,
  tenant: string,
  app: Application,
  kind: string,
  after?: string,
) {
  if (app.connectorType !== 'csv')
    throw new BadRequestException('CSV export requires a CSV application');
  if (typeof kind !== 'string' || !Object.hasOwn(columns, kind))
    throw new BadRequestException('Invalid export type');
  if (
    after !== undefined &&
    (typeof after !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(after))
  )
    throw new BadRequestException('Invalid export cursor');
  const type = kind as InventoryExportKind;
  const entity =
    type === 'accounts' ? Account : type === 'entitlements' ? Authorization : AccountAuthorization;
  const query = m
    .createQueryBuilder(entity, 'record')
    .where('record.tenantId = :tenant AND record.applicationId = :applicationId', {
      tenant,
      applicationId: app.id,
    });
  if (after) query.andWhere('record.id > :after', { after });
  query.orderBy('record.id', 'ASC').take(INVENTORY_EXPORT_BATCH_SIZE + 1);
  let rows: Record<string, unknown>[];
  if (type === 'memberships') {
    query
      .innerJoin(
        Account,
        'account',
        'account.tenantId = record.tenantId AND account.applicationId = record.applicationId AND account.id = record.accountId',
      )
      .innerJoin(
        Authorization,
        'entitlement',
        'entitlement.tenantId = record.tenantId AND entitlement.applicationId = record.applicationId AND entitlement.id = record.authorizationId',
      )
      .select('record.id', 'id');
    for (const key of ['accountId', 'authorizationId', 'source'])
      query.addSelect(`record.${key}`, key);
    query.addSelect(
      'account_last_observed(record.tenant_id,record.account_id,record.observed_at)',
      'observedAt',
    );
    for (const [path, key] of [
      ['account.externalId', 'accountExternalId'],
      ['account.accountType', 'accountType'],
      ['account.username', 'username'],
      ['entitlement.externalId', 'entitlementExternalId'],
      ['entitlement.kind', 'entitlementType'],
      ['entitlement.name', 'entitlementName'],
    ])
      query.addSelect(path, key);
    // Raw joined queries do not apply TypeORM's entity pagination.
    query.limit(INVENTORY_EXPORT_BATCH_SIZE + 1);
    rows = await query.getRawMany();
  } else {
    rows = (await query.getMany()) as unknown as Record<string, unknown>[];
  }
  const more = rows.length > INVENTORY_EXPORT_BATCH_SIZE;
  rows = rows.slice(0, INVENTORY_EXPORT_BATCH_SIZE);
  const fields = columns[type];
  const csv = rows
    .map((row) => fields.map((field) => inventoryCsvCell(row[field])).join(',') + '\r\n')
    .join('');
  return {
    filename: `${app.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'application'}-${type}.csv`,
    header: fields.map(inventoryCsvCell).join(',') + '\r\n',
    csv,
    count: rows.length,
    nextCursor: more ? String(rows[rows.length - 1].id) : null,
  };
}
