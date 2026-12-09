import { compile, baseCatalog, parseExpression } from '../../src/modules/reporting/query';
import { validatePolicy } from '../../src/modules/access-requests/access-requests.policy';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { recipientOptionsQuery } from '../../src/modules/access-requests/recipient-options';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import type { Delegation } from '../../src/modules/access-requests/access-requests.policy';

test('recipient search rejects malformed paging before opening a tenant transaction', async () => {
  const service = new AccessRequests(
    {
      run: () => {
        throw new Error('must not query');
      },
    } as any,
    {} as any,
    {} as any,
  );
  for (const [search, offset] of [
    ['x'.repeat(201), 0],
    [[], 0],
    ['', -1],
    ['', 0.5],
    ['', 10000001],
  ] as const) {
    await assert.rejects(
      service.recipientOptions('tenant', 'actor', search as string, offset),
      /Invalid recipient/,
    );
  }
});

test('recipient query uses bound parameters for attribute names and literal wildcard searches', () => {
  const query = recipientOptionsQuery(
    'tenant',
    { id: 'person', attributes: { department: 'Finance' } },
    false,
    [{ type: 'attribute', key: 'department' }],
    '50%_',
    50,
  );
  assert.ok(!query.sql.includes('Finance'));
  assert.ok(!query.sql.includes('department'));
  assert.ok(query.parameters.includes('department'));
  assert.ok(query.parameters.includes('"Finance"'));
  assert.ok(query.parameters.includes('%50!%!_%'));
  assert.equal(query.parameters.at(-1), 50);
});

test(
  'PostgreSQL recipient lookup filters before pagination across a large tenant and preserves delegation boundaries',
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async () => {
    const source = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
    await source.initialize();
    const runner = source.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    const tenant = randomUUID(),
      otherTenant = randomUUID(),
      self = randomUUID(),
      child = randomUUID(),
      grandchild = randomUUID(),
      inactive = randomUUID(),
      other = randomUUID();
    try {
      // A connection-local table shadows domain data; no tenant data or migrations are changed.
      await runner.query(
        `CREATE TEMP TABLE identities (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, display_name text NOT NULL, email text, status text NOT NULL, manager_id uuid, attributes jsonb NOT NULL DEFAULT '{}'::jsonb) ON COMMIT DROP`,
      );
      await runner.query(
        `INSERT INTO identities(id, tenant_id, display_name, status, manager_id, attributes) VALUES
      ($1,$2,'Requester','active',NULL,'{"department":"Finance"}'),
      ($3,$2,'Direct report','active',$1,'{"department":"Engineering"}'),
      ($4,$2,'Indirect report','active',$3,'{}'),
      ($5,$2,'Inactive report','inactive',$1,'{}'),
      ($6,$7,'Other tenant','active',$1,'{"department":"Finance"}')`,
        [self, tenant, child, grandchild, inactive, other, otherTenant],
      );
      await runner.query(
        `INSERT INTO identities(id, tenant_id, display_name, email, status, attributes)
      SELECT md5('recipient-' || n)::uuid, $1, 'Person ' || lpad(n::text,6,'0'), 'person-' || n || '@example.test', 'active', '{"department":"Finance"}'::jsonb FROM generate_series(1,100000) n`,
        [tenant],
      );
      await runner.query(
        `INSERT INTO identities VALUES ($1,$2,'Literal 50%_ employee',NULL,'active',NULL,'{"department":"Finance"}')`,
        [randomUUID(), tenant],
      );
      const lookup = async (
        rules: Delegation[],
        allowSelf = false,
        search = '',
        offset = 0,
        id?: string,
      ) => {
        const query = recipientOptionsQuery(
          tenant,
          { id: self, attributes: { department: 'Finance' } },
          allowSelf,
          rules,
          search,
          offset,
          id,
        );
        return (await runner.query(query.sql, query.parameters))[0] as {
          total: number;
          items: { id: string; displayName: string }[];
        };
      };
      assert.deepEqual(await lookup([]), { total: 0, items: [] });
      assert.equal((await lookup([], true)).items[0].id, self);
      assert.deepEqual(
        (await lookup([{ type: 'manager', depth: 'direct' }])).items.map((item) => item.id),
        [child],
      );
      const hierarchy = await lookup([{ type: 'manager', depth: 'hierarchy' }]);
      assert.deepEqual(
        new Set(hierarchy.items.map((item) => item.id)),
        new Set([child, grandchild]),
      );
      const attributes: Delegation[] = [{ type: 'attribute', key: 'department' }];
      const page = await lookup(attributes, false, 'Person', 2500);
      assert.equal(page.total, 100000);
      assert.equal(page.items.length, 50);
      assert.equal(page.items[0].displayName, 'Person 002501');
      assert.equal((await lookup(attributes, false, 'person-99999@example.test')).total, 1);
      assert.equal((await lookup(attributes, false, '50%_')).total, 1);
      assert.equal((await lookup(attributes, false, '', 0, self)).total, 0);
      assert.equal((await lookup(attributes, false, '', 0, other)).total, 0);
      assert.equal((await lookup(attributes, false, 'No match')).total, 0);
      const end = await lookup(attributes, false, 'Person', 100100);
      assert.equal(end.total, 100000);
      assert.deepEqual(end.items, []);
      const selection = (text: string) =>
        compile(
          {
            version: 1,
            dataset: 'identities',
            filter: parseExpression(text),
            columns: ['id'],
            groups: [],
            measures: [],
            order: [],
          },
          baseCatalog(),
          tenant,
        );
      const advancedLookup = async (
        requesterFilter: string,
        recipientFilter: string,
        extras: Delegation[] = [],
        id?: string,
        offset = 0,
      ) => {
        const query = recipientOptionsQuery(
          tenant,
          { id: self, attributes: { department: 'Finance' } },
          false,
          extras,
          '',
          offset,
          id,
          [{ requester: selection(requesterFilter), recipient: selection(recipientFilter) }],
        );
        return (await runner.query(query.sql, query.parameters))[0] as {
          total: number;
          items: { id: string; displayName: string }[];
        };
      };
      const advanced = await advancedLookup(
        'displayName = "Requester"',
        'displayName startsWith "Person"',
        [],
        undefined,
        2500,
      );
      assert.equal(advanced.total, 100000);
      assert.equal(advanced.items.length, 50);
      assert.equal(advanced.items[0].displayName, 'Person 002501');
      assert.equal((await advancedLookup('displayName = "Not requester"', 'true')).total, 0);
      assert.equal((await advancedLookup('true', 'true', [], self)).total, 0);
      assert.equal((await advancedLookup('true', 'true', [], inactive)).total, 0);
      assert.equal((await advancedLookup('true', 'true', [], other)).total, 0);
      assert.deepEqual(
        (await advancedLookup('false', 'true', [{ type: 'manager', depth: 'direct' }])).items.map(
          (i) => i.id,
        ),
        [child],
      );
      const pairedQuery = recipientOptionsQuery(
        tenant,
        { id: self, attributes: {} },
        false,
        [],
        '',
        0,
        grandchild,
        [
          { requester: selection('true'), recipient: selection('displayName = "Direct report"') },
          {
            requester: selection('false'),
            recipient: selection('displayName = "Indirect report"'),
          },
        ],
      );
      assert.equal((await runner.query(pairedQuery.sql, pairedQuery.parameters))[0].total, 0);
      // Cycles stop, while descendants through an inactive intermediary still follow the policy.
      await runner.query('UPDATE identities SET manager_id=$1 WHERE id=$2', [grandchild, self]);
      assert.equal((await lookup([{ type: 'manager', depth: 'hierarchy' }])).total, 2);
      await runner.query("UPDATE identities SET status='inactive' WHERE id=$1", [child]);
      assert.deepEqual(
        (await lookup([{ type: 'manager', depth: 'hierarchy' }])).items.map((item) => item.id),
        [grandchild],
      );
      const missing = recipientOptionsQuery(
        tenant,
        { id: self, attributes: { department: null } },
        false,
        attributes,
        '',
        0,
      );
      assert.equal((await runner.query(missing.sql, missing.parameters))[0].total, 0);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
      await source.destroy();
    }
  },
);

test('advanced request policy requires both filters and enforces size and rule limits', () => {
  const rule = {
    type: 'filter' as const,
    requesterFilter: parseExpression('true'),
    recipientFilter: parseExpression('status = "active"'),
  };
  assert.deepEqual(validatePolicy({ allowSelf: false, delegation: [rule] }), [rule]);
  assert.throws(
    () =>
      validatePolicy({ allowSelf: false, delegation: [{ ...rule, requesterFilter: null } as any] }),
    /requester and recipient/,
  );
  assert.throws(
    () => validatePolicy({ allowSelf: false, delegation: Array(11).fill(rule) }),
    /Delegation/,
  );
  assert.throws(
    () =>
      validatePolicy({
        allowSelf: false,
        delegation: [
          {
            ...rule,
            recipientFilter: {
              kind: 'condition',
              field: 'email',
              op: 'eq',
              value: 'x'.repeat(16000),
            },
          },
        ],
      }),
    /16 KB/,
  );
});
