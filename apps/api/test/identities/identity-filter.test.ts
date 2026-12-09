import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EntityManager } from 'typeorm';
import { identityFilter, parseIdentityFilter } from '../../src/modules/identities/identity-filter';
import { compile, parseExpression } from '../../src/modules/reporting/query';
import { queryCatalog } from '../../src/modules/reporting/catalog';
import { validateRule } from '../../src/modules/roles/roles.policy';

const m = {
  query: async () => [
    {
      identity_type: 'human',
      key: 'cost',
      display_name: 'Cost',
      data_type: 'number',
      multi_valued: false,
    },
  ],
} as unknown as EntityManager;
test('directory and assignment selection use the exact reporting predicate, including typed attributes and relationships', async () => {
  const catalog = await queryCatalog(m, 'tenant');
  const cost = catalog.identities.fields.find((f) => f.label === 'Cost (human)')!.key;
  const filter = parseExpression(
    `${cost} = 0 AND accounts.none(application.any(name = "Payroll"))`,
  );
  const rule = validateRule({ type: 'filter', filter });
  assert.equal(rule?.type, 'filter');
  const selected = await identityFilter(m, 'tenant', parseIdentityFilter(JSON.stringify(filter)));
  const report = compile(
    {
      version: 1,
      dataset: 'identities',
      filter,
      columns: ['displayName'],
      groups: [],
      measures: [],
      order: [],
    },
    catalog,
    'tenant',
  );
  assert.equal(selected.countSql, report.countSql);
  assert.deepEqual(selected.params, report.params);
  assert.equal(selected.params[0], 'tenant');
  assert.ok(selected.params.includes(0));
  assert.match(selected.countSql, /tenant_id=root.tenant_id/);
  assert.ok(!selected.countSql.includes('Payroll'));
});
test('invalid, stale and overcomplex identity selections fail closed', async () => {
  assert.throws(() => parseIdentityFilter('{broken'), /Invalid identity filter/);
  for (const filter of [
    null,
    {},
    { kind: 'condition', field: 'password', op: 'eq', value: 'x' },
    { kind: 'all', children: Array(51).fill({ kind: 'all', children: [] }) },
  ]) {
    await assert.rejects(identityFilter(m, 'tenant', filter as any));
  }
  assert.throws(
    () => validateRule({ type: 'filter', filter: { value: 'x'.repeat(16000) } }),
    /16 KB/,
  );
});
