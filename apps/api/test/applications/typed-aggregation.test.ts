import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { WebServicesConnector } from '../../src/modules/applications/connectors/definitions/webservices/connector';
import type { WebServicesConfig } from '../../src/modules/applications/connectors/remote-config';
import { collectInventory } from '../support/collect-inventory';
const user = { externalId: 'user-1', username: 'alex', status: 'active', attributes: {} };
const group = { externalId: 'group-1', name: 'Readers', attributes: {} };
function config(): WebServicesConfig {
  return {
    baseUrl: 'https://example.test/api',
    auth: 'none',
    operations: {},
    objectTypes: {
      accounts: [
        {
          key: 'user',
          label: 'Users',
          operations: { aggregate: { enabled: true, method: 'GET', path: 'accounts' } },
        },
      ],
      entitlements: [
        {
          key: 'group',
          label: 'Groups',
          operations: { aggregate: { enabled: true, method: 'GET', path: 'entitlements' } },
        },
      ],
    },
  };
}
test('independent default account and entitlement collections aggregate and paginate without a combined import', async () => {
  const calls: string[] = [];
  const connector = new WebServicesConnector(config(), {
    tenant: 'tenant',
    actor: 'actor',
    secret: '',
    transport: async (input) => {
      const path = new URL(String(input)).pathname;
      calls.push(path);
      if (path.endsWith('/accounts'))
        return Response.json({
          accounts: [user],
          authorizations: [],
          memberships: [],
          next: 'accounts-page-2',
        });
      if (path.endsWith('/accounts-page-2'))
        return Response.json({
          accounts: [{ ...user, externalId: 'user-2', username: 'second' }],
          authorizations: [],
          memberships: [],
        });
      return Response.json({
        accounts: [],
        authorizations: [group],
        memberships: [{ account: 'user-1', authorization: 'group-1' }],
      });
    },
  });
  const snapshot = await collectInventory(connector);
  assert.equal(snapshot.accounts.length, 2);
  assert.equal(snapshot.accounts[0].accountType, 'user');
  assert.equal(snapshot.authorizations[0].kind, 'group');
  assert.equal(snapshot.memberships[0].entitlementType, 'group');
  assert.deepEqual(calls, ['/api/accounts', '/api/accounts-page-2', '/api/entitlements']);
  calls.length = 0;
  assert.equal((await connector.sampleAccounts()).length, 1);
  assert.deepEqual(calls, ['/api/accounts']);
});
test('custom user aggregation replaces the SCIM users request and preserves default group memberships', async () => {
  const settings = config();
  delete settings.objectTypes!.entitlements[0].operations;
  settings.protocol = {
    type: 'scim',
    version: 1,
    usersPath: 'Users',
    groupsPath: 'Groups',
    pageSize: 100,
    aggregateGroups: true,
  };
  const calls: string[] = [];
  const connector = new WebServicesConnector(settings, {
    tenant: 'tenant',
    actor: 'actor',
    secret: '',
    transport: async (input) => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      if (url.pathname.endsWith('/accounts'))
        return Response.json({ accounts: [user], authorizations: [], memberships: [] });
      assert.ok(url.pathname.endsWith('/Groups'));
      return Response.json({
        Resources: [{ id: 'group-1', displayName: 'Readers', members: [{ value: 'user-1' }] }],
        totalResults: 1,
        startIndex: 1,
        itemsPerPage: 1,
      });
    },
  });
  const snapshot = await collectInventory(connector);
  assert.deepEqual(calls, ['/api/accounts', '/api/Groups']);
  assert.equal(snapshot.accounts.length, 1);
  assert.equal(snapshot.memberships[0].account, 'user-1');
});
test('custom group aggregation replaces the SCIM groups request while retaining default users', async () => {
  const settings = config();
  delete settings.objectTypes!.accounts[0].operations;
  settings.protocol = {
    type: 'scim',
    version: 1,
    usersPath: 'Users',
    groupsPath: 'Groups',
    pageSize: 100,
    aggregateGroups: true,
  };
  const calls: string[] = [];
  const connector = new WebServicesConnector(settings, {
    tenant: 'tenant',
    actor: 'actor',
    secret: '',
    transport: async (input) => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      if (url.pathname.endsWith('/entitlements'))
        return Response.json({
          accounts: [],
          authorizations: [group],
          memberships: [{ account: 'user-1', authorization: 'group-1' }],
        });
      assert.ok(url.pathname.endsWith('/Users'));
      return Response.json({
        Resources: [{ id: 'user-1', userName: 'alex', active: true }],
        totalResults: 1,
        startIndex: 1,
        itemsPerPage: 1,
      });
    },
  });
  const snapshot = await collectInventory(connector);
  assert.deepEqual(calls, ['/api/entitlements', '/api/Users']);
  assert.equal(snapshot.authorizations.length, 1);
  assert.equal(snapshot.memberships.length, 1);
});
test('a disabled configured collection fails aggregation before reading an incomplete inventory', async () => {
  const settings = config();
  settings.objectTypes!.accounts[0].operations!.aggregate!.enabled = false;
  const connector = new WebServicesConnector(settings, {
    tenant: 'tenant',
    actor: 'actor',
    secret: '',
    transport: async () => {
      throw new Error('No request should run');
    },
  });
  await assert.rejects(collectInventory(connector), /Enable the Users collection/);
});

test('custom Entra account aggregation keeps native group membership handling without fetching users twice', async () => {
  const settings = config();
  settings.baseUrl = 'https://graph.microsoft.com/v1.0';
  settings.auth = 'oauth2';
  settings.oauth2 = {
    tokenUrl:
      'https://login.microsoftonline.com/11111111-1111-1111-1111-111111111111/oauth2/v2.0/token',
    clientId: '22222222-2222-2222-2222-222222222222',
    scope: 'https://graph.microsoft.com/.default',
  };
  settings.protocol = { type: 'entra', version: 1, userProperties: [], groupProperties: [] };
  delete settings.objectTypes!.entitlements[0].operations;
  const paths: string[] = [];
  const connector = new WebServicesConnector(settings, {
    tenant: 'tenant',
    actor: 'actor',
    secret: 'secret',
    transport: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/token')) return Response.json({ access_token: 'token' });
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer token');
      paths.push(url.pathname);
      if (url.pathname.endsWith('/accounts'))
        return Response.json({ accounts: [user], authorizations: [], memberships: [] });
      if (url.pathname.endsWith('/members')) return Response.json({ value: [{ id: 'user-1' }] });
      assert.ok(url.pathname.endsWith('/groups'));
      return Response.json({ value: [{ id: 'group-1', displayName: 'Readers' }] });
    },
  });
  const snapshot = await collectInventory(connector);
  assert.deepEqual(paths, ['/v1.0/accounts', '/v1.0/groups', '/v1.0/groups/group-1/members']);
  assert.equal(snapshot.memberships[0].account, 'user-1');
});

test('generic aggregation classifies mixed records with rules and defaults, including memberships', async () => {
  const settings: WebServicesConfig = {
    baseUrl: 'https://example.test/api',
    auth: 'none',
    objectTypes: {
      accounts: [
        { key: 'user', label: 'Users' },
        { key: 'service', label: 'Service accounts' },
      ],
      entitlements: [
        { key: 'group', label: 'Groups' },
        { key: 'permission', label: 'Permissions' },
      ],
    },
    operations: {
      aggregate: {
        enabled: true,
        method: 'GET',
        path: 'inventory',
        typeMapping: {
          accounts: {
            attribute: 'attributes/category',
            defaultType: 'user',
            rules: [{ value: 'system', type: 'service' }],
          },
          entitlements: {
            attribute: 'attributes/category',
            defaultType: 'group',
            rules: [{ value: 'right', type: 'permission' }],
          },
        },
      },
    },
  };
  const connector = new WebServicesConnector(settings, {
    tenant: 'tenant',
    actor: 'actor',
    secret: '',
    transport: async () =>
      Response.json({
        accounts: [user, { ...user, externalId: 'svc-1', attributes: { category: 'system' } }],
        authorizations: [{ ...group, attributes: { category: 'right' } }],
        memberships: [{ account: 'svc-1', authorization: 'group-1' }],
      }),
  });
  const snapshot = await collectInventory(connector);
  assert.deepEqual(
    snapshot.accounts.map((account) => account.accountType),
    ['user', 'service'],
  );
  assert.equal(snapshot.authorizations[0].kind, 'permission');
  assert.deepEqual(snapshot.memberships[0], {
    account: 'svc-1',
    authorization: 'group-1',
    accountType: 'service',
    entitlementType: 'permission',
  });
  assert.deepEqual(
    (await connector.sampleAccounts()).map((account) => account.accountType),
    ['user', 'service'],
  );
});

test('explicit generic writes serve additional account types and type overrides take precedence', async () => {
  const settings: WebServicesConfig = {
    baseUrl: 'https://example.test/api',
    auth: 'none',
    objectTypes: {
      accounts: [
        { key: 'user', label: 'Users' },
        {
          key: 'service',
          label: 'Service accounts',
          operations: { update: { enabled: true, method: 'PATCH', path: 'services/{externalId}' } },
        },
      ],
      entitlements: [{ key: 'group', label: 'Groups' }],
    },
    operations: {
      create: { enabled: true, method: 'POST', path: 'all-accounts' },
      update: { enabled: true, method: 'PATCH', path: 'all-accounts/{externalId}' },
      delete: { enabled: false, method: 'DELETE', path: 'all-accounts/{externalId}' },
    },
  };
  const paths: string[] = [];
  const connector = new WebServicesConnector(settings, {
    tenant: 'tenant',
    actor: 'actor',
    secret: '',
    transport: async (input) => {
      paths.push(new URL(String(input)).pathname);
      return Response.json({ id: 'new-service' });
    },
  });
  assert.equal(connector.supports('create', 'service'), true);
  assert.equal(connector.supports('delete', 'service'), false);
  assert.deepEqual(
    await connector.provision({
      action: 'create',
      externalId: null,
      accountType: 'service',
      attributes: { name: 'system' },
    }),
    { id: 'new-service' },
  );
  await connector.provision({
    action: 'update',
    accountType: 'service',
    externalId: 'svc-1',
    attributes: {},
  });
  assert.deepEqual(paths, ['/api/all-accounts', '/api/services/svc-1']);
});

test('type classification rejects unknown targets and ambiguous untyped memberships', async () => {
  const settings: WebServicesConfig = {
    baseUrl: 'https://example.test/api',
    auth: 'none',
    objectTypes: {
      accounts: [
        { key: 'user', label: 'Users' },
        { key: 'service', label: 'Service accounts' },
      ],
      entitlements: [{ key: 'group', label: 'Groups' }],
    },
    operations: {
      aggregate: {
        enabled: true,
        method: 'GET',
        path: 'inventory',
        typeMapping: {
          accounts: {
            attribute: 'attributes/category',
            defaultType: 'user',
            rules: [{ value: 'system', type: 'service' }],
          },
        },
      },
    },
  };
  const connector = new WebServicesConnector(settings, {
    tenant: 'tenant',
    actor: 'actor',
    secret: '',
    transport: async () =>
      Response.json({
        accounts: [user, { ...user, attributes: { category: 'system' } }],
        authorizations: [{ ...group, kind: 'group' }],
        memberships: [{ account: user.externalId, authorization: group.externalId }],
      }),
  });
  await assert.rejects(collectInventory(connector), /ambiguous/);
  settings.operations.aggregate!.typeMapping!.accounts!.defaultType = 'unknown';
  assert.throws(
    () => new WebServicesConnector(settings, { tenant: 'tenant', actor: 'actor', secret: '' }),
    /configured object types/,
  );
});
