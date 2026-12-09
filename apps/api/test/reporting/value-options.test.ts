import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EntityManager } from 'typeorm';
import { addValueExamples, storedValueOptions } from '../../src/modules/reporting/value-options';
import { baseCatalog, addAttributes } from '../../src/modules/reporting/query';

test('catalog offers configured identity statuses, domain enums and typed boolean examples', async () => {
  const catalog = baseCatalog();
  await addValueExamples(
    {
      query: async () => [
        { key: 'employee', statuses: ['active', 'on_leave'] },
        { key: 'contractor', statuses: ['active', 'ended'] },
      ],
    } as unknown as EntityManager,
    'tenant',
    catalog,
  );
  assert.deepEqual(catalog.identities.fields.find((f) => f.key === 'status')?.examples, [
    'active',
    'on_leave',
    'ended',
  ]);
  assert.deepEqual(catalog.identities.fields.find((f) => f.key === 'kind')?.examples, [
    'employee',
    'contractor',
  ]);
  assert.ok(catalog.accounts.fields.find((f) => f.key === 'status')?.examples?.includes('locked'));
  assert.deepEqual(catalog.entitlements.fields.find((f) => f.key === 'privileged')?.examples, [
    true,
    false,
  ]);
});

test('stored suggestions bind tenant, keys and literal search, flatten values, and cap results', async () => {
  const catalog = baseCatalog();
  addAttributes(catalog, [
    {
      identity_type: 'human',
      key: "cost'",
      display_name: 'Cost',
      data_type: 'number',
      multi_valued: true,
    },
  ]);
  const field = catalog.identities.fields.at(-1)!;
  const queries: { sql: string; params?: unknown[] }[] = [];
  const manager = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params });
      return sql.startsWith('SET') ? [] : Array.from({ length: 51 }, (_, value) => ({ value }));
    },
  } as unknown as EntityManager;
  const result = await storedValueOptions(
    manager,
    'tenant',
    catalog,
    'identities',
    field.key,
    "50%_'",
  );
  assert.equal(result.items.length, 50);
  assert.equal(result.more, true);
  assert.equal(result.items[0], 0);
  assert.match(queries[0].sql, /2000ms/);
  assert.match(queries[1].sql, /root.tenant_id=\$1/);
  assert.match(queries[1].sql, /jsonb_array_elements/);
  assert.match(queries[1].sql, /LIMIT 51/);
  assert.ok(!queries[1].sql.includes("cost'"));
  assert.deepEqual(queries[1].params?.[0], 'tenant');
  assert.ok(queries[1].params?.includes("cost'"));
  assert.ok(queries[1].params?.includes("%50\\%\\_'%"));
  for (const [dataset, key] of [
    ['__proto__', 'x'],
    ['identities', 'password'],
  ])
    await assert.rejects(
      storedValueOptions(manager, 'tenant', catalog, dataset, key, ''),
      /supported dataset/,
    );
});
