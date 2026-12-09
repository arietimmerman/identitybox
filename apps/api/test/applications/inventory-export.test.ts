import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EntityManager } from 'typeorm';
import { Application } from '../../src/modules/applications/application.entity';
import {
  exportInventoryPage,
  inventoryCsvCell,
  INVENTORY_EXPORT_BATCH_SIZE,
} from '../../src/modules/applications/inventory-export';
import { parseCsv } from '../../src/modules/applications/connectors/definitions/csv/inventory';

const app = { id: 'app', name: '../Example " app', connectorType: 'csv' } as Application;
function manager(rows: Record<string, unknown>[]) {
  const calls: [string, ...unknown[]][] = [];
  const query: Record<string, (...args: any[]) => any> = {};
  for (const key of [
    'where',
    'andWhere',
    'orderBy',
    'take',
    'innerJoin',
    'select',
    'addSelect',
    'limit',
  ])
    query[key] = (...args) => {
      calls.push([key, ...args]);
      return query;
    };
  query.getMany = query.getRawMany = async () => rows;
  return { m: { createQueryBuilder: () => query } as unknown as EntityManager, calls };
}

test('CSV preserves quotes, newlines, Unicode, typed attributes and neutralizes formulas', () => {
  for (const value of ['=1+1', ' +SUM(A1)', '-1', '@command', '\tvalue', '\rvalue', '\nvalue'])
    assert.ok(inventoryCsvCell(value).startsWith('"\''));
  assert.equal(inventoryCsvCell(false), '"false"');
  assert.equal(inventoryCsvCell(0), '"0"');
  const value = 'Renée, "Admin"\nsecond line';
  assert.equal(parseCsv('name\r\n' + inventoryCsvCell(value), ',')[0].name, value);
});

test('export uses tenant/application scope, bounded keyset pagination and stable headers', async () => {
  const rows = Array.from({ length: INVENTORY_EXPORT_BATCH_SIZE + 1 }, (_, i) => ({
    id: String(i),
    externalId: String(i),
    username: '=formula',
    attributes: { count: 0, active: false },
  }));
  const { m, calls } = manager(rows);
  const after = '11111111-1111-4111-8111-111111111111';
  const page = await exportInventoryPage(m, 'tenant', app, 'accounts', after);
  assert.equal(page.count, INVENTORY_EXPORT_BATCH_SIZE);
  assert.equal(page.nextCursor, String(INVENTORY_EXPORT_BATCH_SIZE - 1));
  assert.ok(calls.some((c) => c[0] === 'take' && c[1] === INVENTORY_EXPORT_BATCH_SIZE + 1));
  assert.deepEqual(calls.find((c) => c[0] === 'where')?.[2], {
    tenant: 'tenant',
    applicationId: 'app',
  });
  assert.deepEqual(calls.find((c) => c[0] === 'andWhere')?.[2], { after });
  const records = parseCsv(page.header + page.csv, ',');
  assert.equal(records.length, INVENTORY_EXPORT_BATCH_SIZE);
  assert.equal(records[0].username, "'=formula");
  assert.deepEqual(JSON.parse(records[0].attributes), { count: 0, active: false });
  assert.ok(!page.filename.includes('/'));
});

test('empty inventory yields headers and membership export uses scoped joins', async () => {
  const { m, calls } = manager([]);
  const page = await exportInventoryPage(m, 'tenant', app, 'memberships');
  assert.equal(page.count, 0);
  assert.equal(page.csv, '');
  assert.equal(page.nextCursor, null);
  assert.ok(page.header.includes('"entitlementType"'));
  const joins = calls.filter((c) => c[0] === 'innerJoin');
  assert.equal(joins.length, 2);
  for (const join of joins) assert.match(String(join[3]), /tenantId.*applicationId/);
});

test('invalid export kinds, cursors and non-CSV connectors are rejected', async () => {
  const { m } = manager([]);
  for (const kind of ['invalid', '__proto__', 'toString'])
    await assert.rejects(exportInventoryPage(m, 'tenant', app, kind), /export type/);
  await assert.rejects(exportInventoryPage(m, 'tenant', app, 'accounts', 'bad'), /cursor/);
  await assert.rejects(
    exportInventoryPage(m, 'tenant', { ...app, connectorType: 'scim' }, 'accounts'),
    /CSV application/,
  );
});
