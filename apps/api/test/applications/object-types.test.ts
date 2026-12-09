import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { sourceKey } from '../../src/contracts/application-object-types';
import { Application } from '../../src/modules/applications/application.entity';
import { Applications } from '../../src/modules/applications/applications.service';
import { InventoryBatch } from '../../src/modules/applications/connectors/connector.types';
import { validateConfig } from '../../src/modules/applications/connectors/connectors.registry';
import type { CsvConfig } from '../../src/modules/applications/connectors/definitions/csv/configuration';
import { csvSnapshot } from '../../src/modules/applications/connectors/definitions/csv/inventory';
import type { EntraConfig } from '../../src/modules/applications/connectors/definitions/entra/configuration';
import { entraSnapshot } from '../../src/modules/applications/connectors/definitions/entra/protocol';
import { WebServicesConnector } from '../../src/modules/applications/connectors/definitions/webservices/connector';
import { validateSnapshot } from '../../src/modules/applications/connectors/definitions/webservices/operations';
import { WebServicesConfig } from '../../src/modules/applications/connectors/remote-config';
import { Correlations } from '../../src/modules/applications/correlation.service';
import { stageAndPublish } from '../support/aggregation-fixture';
import { collectBatches, collectInventory } from '../support/collect-inventory';
const types = {
  accounts: [
    { key: 'user', label: 'People', correlate: true },
    { key: 'service', label: 'Service accounts', accountKind: 'service' as const },
  ],
  entitlements: [
    { key: 'group', label: 'Groups' },
    { key: 'role', label: 'Roles' },
    { key: 'license', label: 'Licenses' },
  ],
};
const snapshot: InventoryBatch = {
  accounts: ['user', 'service'].map((accountType) => ({
    accountType,
    externalId: 'same',
    username: accountType,
    status: 'active',
    attributes: {},
  })),
  authorizations: ['group', 'role', 'license'].map((kind) => ({
    kind,
    externalId: 'same',
    name: kind,
    attributes: {},
  })),
  memberships: [
    { account: 'same', accountType: 'user', authorization: 'same', entitlementType: 'license' },
    { account: 'same', accountType: 'service', authorization: 'same', entitlementType: 'role' },
  ],
};
test('typed snapshots permit repeated IDs across types and reject ambiguous or duplicate edges', async () => {
  validateSnapshot(snapshot);
  assert.throws(() =>
    validateSnapshot({ ...snapshot, accounts: [...snapshot.accounts, snapshot.accounts[0]] }),
  );
  assert.throws(() =>
    validateSnapshot({
      ...snapshot,
      memberships: [...snapshot.memberships, snapshot.memberships[0]],
    }),
  );
  assert.throws(() =>
    validateSnapshot({
      ...snapshot,
      memberships: [{ account: 'same', accountType: 'unknown', authorization: 'same' }],
    }),
  );
  assert.throws(() =>
    validateSnapshot({
      ...snapshot,
      authorizations: [{ ...snapshot.authorizations[0], kind: 'Bad Key' }],
    }),
  );
  const correlation = new Correlations({} as any);
  const keys = await correlation.keys(
    'tenant',
    'actor',
    {
      mode: 'attribute',
      accountPath: ['username'],
      identityPath: ['displayName'],
      ignoreCase: false,
    },
    snapshot.accounts,
  );
  assert.equal((keys as Map<string, unknown>).size, 2);
  assert.equal((keys as Map<string, unknown>).get(sourceKey('service', 'same')), 'service');
});
test('CSV imports distinct account classes and multiple entitlement columns without collisions', () => {
  const config: CsvConfig = {
    delimiter: ',',
    idColumn: 'id',
    usernameColumn: 'name',
    objectTypes: types,
    accountTypeColumn: 'type',
    entitlementColumns: [
      { type: 'group', column: 'groups', separator: '|' },
      { type: 'role', column: 'roles', separator: '|' },
      { type: 'license', column: 'licenses', separator: '|' },
    ],
  };
  validateConfig('csv', config);
  const result = csvSnapshot(
    'id,name,type,groups,roles,licenses\nsame,A,user,same,,same\nsame,B,service,,same,',
    config,
  );
  validateSnapshot(result);
  assert.equal(result.accounts.length, 2);
  assert.equal(result.authorizations.length, 3);
  assert.equal(result.memberships.length, 3);
  assert.throws(
    () => csvSnapshot('id,name,type,groups,roles,licenses\nsame,A,unknown,,,', config),
    /unknown account type/,
  );
  assert.throws(() =>
    validateConfig('csv', {
      ...config,
      objectTypes: { ...types, accounts: [types.accounts[0], types.accounts[0]] },
    }),
  );
});
test('remote collections merge cross-type references and route writes to their own endpoints', async () => {
  const config: WebServicesConfig = {
    baseUrl: 'https://example.test/api',
    auth: 'none',
    objectTypes: {
      ...types,
      accounts: [
        types.accounts[0],
        {
          ...types.accounts[1],
          operations: {
            aggregate: { enabled: true, method: 'GET', path: 'services' },
            update: { enabled: true, method: 'PATCH', path: 'services/{externalId}' },
          },
        },
      ],
      entitlements: [
        types.entitlements[0],
        {
          ...types.entitlements[1],
          operations: {
            aggregate: { enabled: true, method: 'GET', path: 'roles' },
            assign: { enabled: true, method: 'POST', path: 'roles/{entitlementId}/members' },
          },
        },
        types.entitlements[2],
      ],
    },
    operations: {
      aggregate: { enabled: true, method: 'GET', path: 'users' },
      update: { enabled: true, method: 'PATCH', path: 'users/{externalId}' },
    },
  };
  const calls: string[] = [];
  const connector = new WebServicesConnector(config, {
    tenant: 't',
    actor: 'a',
    secret: '',
    transport: async (input, init) => {
      const path = new URL(String(input)).pathname;
      calls.push(`${init?.method} ${path}`);
      if (init?.method !== 'GET') return Response.json({});
      if (path.endsWith('/users'))
        return Response.json({
          accounts: [snapshot.accounts[0]],
          authorizations: [snapshot.authorizations[0]],
          memberships: [],
        });
      if (path.endsWith('/services'))
        return Response.json({
          accounts: [{ ...snapshot.accounts[1], accountType: undefined }],
          authorizations: [],
          memberships: [],
        });
      return Response.json({
        accounts: [],
        authorizations: [{ ...snapshot.authorizations[1], kind: undefined }],
        memberships: [snapshot.memberships[1]],
      });
    },
  });
  const result = await collectInventory(connector);
  assert.equal(result.accounts.length, 2);
  assert.equal(result.authorizations.length, 2);
  assert.equal(result.memberships[0].entitlementType, 'role');
  await connector.provision({
    action: 'update',
    accountType: 'service',
    externalId: 'same',
    attributes: {},
  });
  await connector.provision({
    action: 'assign',
    accountType: 'service',
    entitlementType: 'role',
    entitlementId: 'same',
    externalId: 'same',
    attributes: {},
  });
  assert.ok(calls.includes('PATCH /api/services/same'));
  assert.ok(calls.includes('POST /api/roles/same/members'));
  await assert.rejects(
    connector.provision({
      action: 'disable',
      accountType: 'service',
      externalId: 'same',
      attributes: {},
    }),
    /Configure disable/,
  );
  assert.equal(connector.supports('disable', 'service'), false);
});
test('Entra imports principals, directory roles, licenses and direct typed memberships', async () => {
  const config: EntraConfig = {
    directoryId: '11111111-1111-1111-1111-111111111111',
    clientId: '22222222-2222-2222-2222-222222222222',
    userProperties: [],
    groupProperties: [],
    objectTypes: {
      accounts: [
        { key: 'user', label: 'Users' },
        { key: 'principal', label: 'Service principals', collection: 'entra-service-principals' },
      ],
      entitlements: [
        { key: 'group', label: 'Groups' },
        { key: 'role', label: 'Roles', collection: 'entra-directory-roles' },
        { key: 'license', label: 'Licenses', collection: 'entra-licenses' },
      ],
    },
  };
  validateConfig('entra', config);
  const result = await collectBatches(
    entraSnapshot(config, 'secret', async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.includes('oauth2')) return Response.json({ access_token: 'token' });
      const data: Record<string, unknown[]> = {
        '/v1.0/users': [
          {
            id: 'user',
            userPrincipalName: 'user@example.test',
            assignedLicenses: [{ skuId: 'sku' }],
          },
        ],
        '/v1.0/groups': [{ id: 'group', displayName: 'Group' }],
        '/v1.0/groups/group/members': [{ id: 'user' }],
        '/v1.0/servicePrincipals': [
          { id: 'principal', displayName: 'Automation', accountEnabled: true },
        ],
        '/v1.0/servicePrincipals/principal/memberOf': [{ id: 'group' }],
        '/v1.0/directoryRoles': [{ id: 'role', displayName: 'Reader' }],
        '/v1.0/directoryRoles/role/members': [{ id: 'principal' }, { id: 'user' }],
        '/v1.0/subscribedSkus': [{ id: 'subscription', skuId: 'sku', skuPartNumber: 'M365' }],
      };
      assert.ok(Object.hasOwn(data, path), path);
      return Response.json({ value: data[path] });
    }),
  );
  validateSnapshot(result);
  assert.deepEqual(
    result.accounts.map((a) => a.accountType ?? 'user'),
    ['user', 'principal'],
  );
  assert.equal(result.authorizations.length, 3);
  assert.equal(result.memberships.length, 5);
  assert.ok(
    result.memberships.some((e) => e.accountType === 'principal' && e.entitlementType === 'role'),
  );
});
test(
  'PostgreSQL preserves typed IDs, correct memberships and governance metadata on refresh',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource } = await import('../../src/platform/database/data-source');
    const db = await adminSource().initialize();
    try {
      await db.runMigrations({ transaction: 'all' });
      const [tenant] = await db.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Object types ${randomUUID()}`,
      ]);
      const [app] = await db.query(
        "INSERT INTO applications(tenant_id,name,connector_type,connector_config) VALUES($1,$2,'csv',$3) RETURNING id",
        [
          tenant.id,
          'Typed app',
          JSON.stringify({
            delimiter: ',',
            idColumn: 'id',
            usernameColumn: 'name',
            objectTypes: types,
          }),
        ],
      );
      const applications = new Applications({} as any, {} as any, {} as any, {} as any, {} as any);
      const application = {
        connectorType: 'csv',
        connectorConfig: { objectTypes: types },
        missingAccountAction: 'disable',
      } as Application;
      const persist = (source: InventoryBatch) =>
        db.transaction((m) => stageAndPublish(m, tenant.id, app.id, application, source));
      await persist(snapshot);
      const edges = await db.query(
        'SELECT a.account_type,e.kind FROM account_authorizations aa JOIN accounts a ON a.id=aa.account_id JOIN authorizations e ON e.id=aa.authorization_id WHERE aa.tenant_id=$1 ORDER BY a.account_type',
        [tenant.id],
      );
      assert.deepEqual(edges, [
        { account_type: 'service', kind: 'role' },
        { account_type: 'user', kind: 'license' },
      ]);
      const before = await db.query(
        'SELECT id, account_type FROM accounts WHERE tenant_id=$1 ORDER BY account_type',
        [tenant.id],
      );
      await db.query("UPDATE authorizations SET description='Keep governance' WHERE tenant_id=$1", [
        tenant.id,
      ]);
      await persist({
        ...snapshot,
        accounts: [{ ...snapshot.accounts[0], username: 'Renamed' }],
        memberships: [snapshot.memberships[0]],
      });
      const after = await db.query(
        'SELECT id, account_type, status, kind FROM accounts WHERE tenant_id=$1 ORDER BY account_type',
        [tenant.id],
      );
      assert.deepEqual(
        after.map(({ id, account_type }: { id: string; account_type: string }) => ({
          id,
          account_type,
        })),
        before,
      );
      assert.equal(after[0].status, 'disabled');
      assert.equal(after[0].kind, 'service');
      assert.equal(after[1].status, 'active');
      assert.ok(
        (
          await db.query('SELECT description FROM authorizations WHERE tenant_id=$1', [tenant.id])
        ).every((a: { description: string }) => a.description === 'Keep governance'),
      );
      await assert.rejects(
        persist({ ...snapshot, memberships: [{ account: 'missing', authorization: 'same' }] }),
      );
      assert.equal(
        (
          await db.query('SELECT count(*) FROM account_authorizations WHERE tenant_id=$1', [
            tenant.id,
          ])
        )[0].count,
        '1',
      );
    } finally {
      await db.destroy();
    }
  },
);

test('entitlement type schemas persist in connector config with bounded, safe attribute paths', () => {
  const field = {
    path: ['attributes', 'scope'],
    label: 'Scope',
    dataType: 'string',
    multiValued: true,
  };
  const config = (schema: unknown) => ({
    delimiter: ',',
    idColumn: 'id',
    usernameColumn: 'name',
    objectTypes: { ...types, entitlements: [{ key: 'group', label: 'Groups', schema }] },
  });
  const saved = config([field, { ...field, path: ['name'], label: 'Name' }]);
  assert.doesNotThrow(() => validateConfig('csv', saved));
  assert.deepEqual(JSON.parse(JSON.stringify(saved)).objectTypes.entitlements[0].schema[0], field);
  for (const invalid of [
    [field, field],
    [{ ...field, path: ['attributes', '__proto__'] }],
    [{ ...field, path: ['username'] }],
    [{ ...field, path: ['attributes', ''] }],
    [{ ...field, dataType: 'invalid' }],
    [{ ...field, label: '' }],
    [{ ...field, multiValued: 'yes' }],
    Array.from({ length: 501 }, (_, i) => ({ ...field, path: ['attributes', String(i)] })),
  ])
    assert.throws(() => validateConfig('csv', config(invalid)));
  assert.throws(() =>
    validateConfig('csv', {
      ...config([]),
      objectTypes: { ...types, accounts: [{ key: 'user', label: 'Users', schema: [field] }] },
    }),
  );
});
