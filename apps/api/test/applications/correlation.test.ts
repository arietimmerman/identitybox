import { BadRequestException } from '@nestjs/common';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import {
  CorrelationConfig,
  correlationKey,
  Correlations,
  validateCorrelation,
} from '../../src/modules/applications/correlation.service';
import { evaluateAsync, prepareRules } from '../../src/platform/transforms/core';
import { TransformService } from '../../src/platform/transforms/service';
import { finishAggregation } from '../support/aggregation-fixture';
import { createApiTestClient, createTestSession } from '../support/api-fixture';

const standard: CorrelationConfig = {
  mode: 'attribute',
  accountPath: ['attributes', 'mail'],
  identityPath: ['email'],
  ignoreCase: false,
};
test('correlation accepts only supported paths, modes and scalar results', () => {
  for (const config of [
    { mode: 'disabled' },
    standard,
    {
      mode: 'javascript',
      identityPath: ['attributes', 'employeeId'],
      code: 'function transform(account) { return account.externalId; }',
    },
  ])
    assert.doesNotThrow(() => validateCorrelation(config));
  for (const config of [
    null,
    {},
    { mode: 'disabled', code: 'x' },
    { ...standard, ignoreCase: 'true' },
    { ...standard, accountPath: ['identityId'] },
    { ...standard, identityPath: ['email); DROP TABLE identities;'] },
    { ...standard, identityPath: ['attributes', '__proto__'] },
    { mode: 'javascript', identityPath: ['email'], code: '' },
  ])
    assert.throws(() => validateCorrelation(config));
  for (const input of [undefined, null, '', '   ']) assert.equal(correlationKey(input), null);
  for (const input of [' alice ', 0, false]) assert.equal(correlationKey(input), input);
  for (const input of [{ email: 'alice' }, ['alice'], NaN])
    assert.throws(() => correlationKey(input));
});

test('standard correlation handles nested attributes without invoking JavaScript', async () => {
  const transforms = {
    evaluate: async () => {
      throw new Error('must not run');
    },
  } as unknown as TransformService;
  const service = new Correlations(transforms);
  const keys = await service.keys(
    'tenant',
    'actor',
    { ...standard, accountPath: ['attributes', 'profile', 'mail'] },
    [
      {
        externalId: '1',
        username: 'alice',
        status: 'active',
        attributes: { profile: { mail: 'ALICE' } },
      },
      { externalId: '2', username: 'bob', status: 'active', attributes: {} },
    ],
  );
  assert.deepEqual(
    [...keys],
    [
      [JSON.stringify(['user', '1']), 'ALICE'],
      [JSON.stringify(['user', '2']), null],
    ],
  );
});

test('JavaScript correlation preserves null skips and scalar types through the transform pipeline', async () => {
  const transforms = {
    evaluateBatch: async (_tenant, _actor, items, rules) =>
      Object.fromEntries(
        await Promise.all(
          items.map(async (item) => [
            item.id,
            (
              await evaluateAsync(
                prepareRules(item.attributes, rules),
                (_step, account) => (account as any).attributes.key,
              )
            ).mapped,
          ]),
        ),
      ),
  } as TransformService;
  const service = new Correlations(transforms);
  const values = [null, false, 0, 'alice'];
  const keys = await service.keys(
    'tenant',
    'actor',
    {
      mode: 'javascript',
      identityPath: ['email'],
      code: 'function transform(account) { return account.attributes.key; }',
    },
    values.map((key, i) => ({
      externalId: String(i),
      username: 'user',
      status: 'active',
      attributes: { key },
    })),
  );
  assert.deepEqual([...keys.values()], values);
});

test(
  'application correlation matches uniquely, preserves links and rolls back on JavaScript failure',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createApp } = await import('../../src/main');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const app = await createApp();
    try {
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Correlation ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Other ${randomUUID()}`,
      ]);
      const { token, userId } = await createTestSession(admin, tenant.id, true);
      async function identity(name: string, email: string, tenantId = tenant.id, attributes = {}) {
        const [row] = await admin.query(
          'INSERT INTO identities(tenant_id,display_name,email,attributes) VALUES($1,$2,$3,$4) RETURNING id',
          [tenantId, name, email, attributes],
        );
        return row.id;
      }
      const alice = await identity('Alice', 'alice@example.test', tenant.id, { employeeId: 1e-7 });
      await identity('Other Alice', 'alice@example.test', other.id);
      await identity('Duplicate one', 'duplicate@example.test');
      await identity('Duplicate two', 'DUPLICATE@example.test');
      await identity('Foreign only', 'foreign@example.test', other.id);
      await app.listen(0, '127.0.0.1');
      const origin = await app.getUrl();
      const client = createApiTestClient(origin, tenant.id, token);
      const request = async (path: string, body?: unknown, method?: string) => {
        const response = await client(`applications${path}`, body, method);
        if (path.endsWith('/aggregate') && response.status === 201)
          response.body = await finishAggregation(app, admin, tenant.id, response.body.id);
        return response;
      };
      const body = {
        name: 'Correlated CSV',
        status: 'active',
        connectorType: 'csv',
        connectorConfig: { delimiter: ',', idColumn: 'id', usernameColumn: 'name' },
        missingAccountAction: 'keep',
      };
      let application = (await request('', { ...body, correlationConfig: standard })).body;
      const id = application.id;
      const csv =
        'id,name,mail\n1,Alice,ALICE@example.test\n2,Missing,\n3,Duplicate,duplicate@example.test\n4,Foreign,foreign@example.test';
      const imported = await request(`/${id}/aggregate`, { csv });
      assert.equal(imported.status, 201, JSON.stringify(imported.body));
      let inventory = (await request(`/${id}/inventory`)).body;
      assert.equal(inventory.accounts.find((a: any) => a.externalId === '1').identityId, null);
      // Case-sensitive duplicate value has exactly one match. Preserve this existing link later.
      const existingLink = inventory.accounts.find((a: any) => a.externalId === '3').identityId;
      assert.ok(existingLink);
      async function configure(config: CorrelationConfig) {
        const result = await request(
          `/${id}`,
          { ...body, correlationConfig: config, version: (await request(`/${id}`)).body.version },
          'PUT',
        );
        assert.equal(result.status, 200, JSON.stringify(result.body));
        application = result.body;
      }
      await configure({ ...standard, ignoreCase: true });
      const insensitive = await request(`/${id}/aggregate`, {
        csv: csv + '\n5,Ambiguous,Duplicate@example.test',
      });
      assert.equal(insensitive.status, 201);
      assert.deepEqual(insensitive.body.correlation, { linked: 1, unmatched: 2, ambiguous: 1 });
      inventory = (await request(`/${id}/inventory`)).body;
      assert.equal(inventory.accounts.find((a: any) => a.externalId === '1').identityId, alice);
      assert.equal(
        inventory.accounts.find((a: any) => a.externalId === '3').identityId,
        existingLink,
      );
      for (const externalId of ['2', '4', '5'])
        assert.equal(
          inventory.accounts.find((a: any) => a.externalId === externalId).identityId,
          null,
        );
      // Omitted configuration preserves settings for older clients.
      const omitted = await request(
        `/${id}`,
        { ...body, version: (await request(`/${id}`)).body.version },
        'PUT',
      );
      assert.equal(omitted.status, 200);
      application = omitted.body;
      assert.equal(application.correlationConfig.ignoreCase, true);
      assert.equal(
        (
          await request(
            `/${id}`,
            {
              ...body,
              version: (await request(`/${id}`)).body.version,
              correlationConfig: { ...standard, ignoreCase: 'yes' },
            },
            'PUT',
          )
        ).status,
        400,
      );
      const code = 'function transform(account) { return Number(account.attributes.employeeId); }';
      await configure({ mode: 'javascript', identityPath: ['attributes', 'employeeId'], code });
      const transforms = app.get(TransformService),
        original = transforms.evaluateBatch;
      let called = false;
      transforms.evaluateBatch = async (tenantId, actor, batch, rules) => {
        called = true;
        assert.equal(tenantId, tenant.id);
        assert.equal(actor, userId);
        assert.ok(rules[0].transforms[0].code?.endsWith(code));
        assert.equal((batch[0].attributes.account as any).attributes.employeeId, '0.0000001');
        return { '0': { key: 1e-7 } };
      };
      try {
        const scripted = await request(`/${id}/aggregate`, {
          csv: 'id,name,employeeId\n6,Scripted,0.0000001',
        });
        assert.equal(scripted.status, 201, JSON.stringify(scripted.body));
        assert.ok(called);
        inventory = (await request(`/${id}/inventory`)).body;
        assert.equal(inventory.accounts.find((a: any) => a.externalId === '6').identityId, alice);
        transforms.evaluateBatch = async () => {
          throw new BadRequestException('Custom transform failed');
        };
        assert.equal(
          (await request(`/${id}/aggregate`, { csv: 'id,name\n7,Must not persist' })).body
            .taskStatus,
          'failed',
        );
        inventory = (await request(`/${id}/inventory`)).body;
        assert.equal(
          inventory.accounts.some((a: any) => a.externalId === '7'),
          false,
        );
        assert.equal(inventory.runs[0].status, 'failed');
        transforms.evaluateBatch = async () => ({ '0': { key: { invalid: true } } });
        assert.equal(
          (await request(`/${id}/aggregate`, { csv: 'id,name\n7,Must not persist' })).body
            .taskStatus,
          'failed',
        );
      } finally {
        transforms.evaluateBatch = original;
      }
      await configure({ mode: 'disabled' });
      assert.equal(
        (
          await request(`/${id}/aggregate`, {
            csv: 'id,name,mail\n8,Unlinked,alice@example.test\n1,Renamed,foreign@example.test',
          })
        ).status,
        201,
      );
      inventory = (await request(`/${id}/inventory`)).body;
      assert.equal(inventory.accounts.find((a: any) => a.externalId === '8').identityId, null);
      assert.equal(inventory.accounts.find((a: any) => a.externalId === '1').identityId, alice);
    } finally {
      await app.close();
      await admin.destroy();
    }
  },
);

test('ordered rules reject empty, nested, disabled and oversized lists', () => {
  assert.doesNotThrow(() => validateCorrelation({ mode: 'rules', rules: [standard, standard] }));
  for (const rules of [
    [],
    [{ mode: 'disabled' }],
    [{ mode: 'rules', rules: [standard] }],
    [{ ...standard, identityPath: [] }],
    Array(21).fill(standard),
  ])
    assert.throws(() => validateCorrelation({ mode: 'rules', rules }));
});

test('fallback handles missing and unmatched values, preserves first matches and stops ambiguity', async () => {
  const service = new Correlations({
    evaluateBatch: async (_t: string, _a: string, items: any[]) =>
      Object.fromEntries(
        items.map((item) => [item.id, { key: item.attributes.account.attributes.fallback }]),
      ),
  } as unknown as TransformService);
  const config: CorrelationConfig = {
    mode: 'rules',
    rules: [
      standard,
      {
        mode: 'javascript',
        identityPath: ['externalId'],
        code: 'function transform(account) { return account.attributes.fallback; }',
      },
    ],
  };
  const accounts = [
    { id: 'a', attributes: { mail: 'first', fallback: 'second' } },
    { id: 'b', attributes: { mail: 'missing', fallback: false } },
    { id: 'c', attributes: { fallback: 0 } },
    { id: 'd', attributes: { mail: 'duplicate', fallback: 'second' } },
    { id: 'e', attributes: { fallback: 'missing' } },
    { id: 'f', attributes: { mail: 'first' } },
  ].map((a) => ({ ...a, externalId: a.id, username: a.id, status: 'active' as const }));
  const links = new Map<string, string>([['f', 'existing']]);
  let queries = 0;
  const manager = {
    find: async () => accounts.filter((a) => !links.has(a.id)),
    createQueryBuilder: () => {
      const rows =
        queries++ === 0
          ? [
              ['identity1', 'first'],
              ['dup1', 'duplicate'],
              ['dup2', 'duplicate'],
            ]
          : [
              ['identity2', 'second'],
              ['identity3', false],
              ['identity4', 0],
            ];
      const builder = {
        select: () => builder,
        addSelect: () => builder,
        where: () => builder,
        andWhere: () => builder,
        groupBy() {
          return this;
        },
        getRawMany: async () =>
          rows
            .filter(([_, key], index) => rows.findIndex((r) => r[1] === key) === index)
            .map(([id, key]) => ({
              id,
              key: JSON.stringify(key),
              count: rows.filter((r) => r[1] === key).length,
            })),
      };
      return builder;
    },
    update: async (_entity: unknown, criteria: any, values: any) => {
      for (const id of criteria.id.value) links.set(id, values.identityId);
      return { affected: criteria.id.value.length };
    },
  };
  const keys = await service.keys('tenant', 'actor', config, accounts);
  assert.deepEqual(await service.apply(manager as any, 'tenant', 'app', config, keys), {
    linked: 3,
    unmatched: 1,
    ambiguous: 1,
  });
  assert.deepEqual(
    [...links],
    [
      ['f', 'existing'],
      ['a', 'identity1'],
      ['b', 'identity3'],
      ['c', 'identity4'],
    ],
  );
});
