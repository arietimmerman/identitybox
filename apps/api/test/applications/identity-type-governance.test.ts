import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import {
  accountAcceptsIdentity,
  entitlementAcceptsAccount,
} from '../../src/contracts/application-object-types';
import { Application } from '../../src/modules/applications/application.entity';
import { AuthoritativeSources } from '../../src/modules/applications/authoritative-source.service';
import { WebServicesConnector } from '../../src/modules/applications/connectors/definitions/webservices/connector';
import { validateNamedConnectionChanges } from '../../src/modules/applications/connectors/named-connections';
import {
  validateRemoteConfig,
  WebServicesConfig,
} from '../../src/modules/applications/connectors/remote-config';
import { IdentityType } from '../../src/modules/identities/identity-configuration.entities';
import { validateIdentityOwnership } from '../../src/modules/identities/identity-ownership';
import { Identity } from '../../src/modules/identities/identity.entity';
import { collectInventory } from '../support/collect-inventory';

const config = (): WebServicesConfig => ({
  baseUrl: 'https://users.example.com/api',
  auth: 'none',
  operations: {},
  connections: {
    services: { label: 'Service API', baseUrl: 'https://services.example.com/v2', auth: 'none' },
  },
  objectTypes: {
    accounts: [
      { key: 'user', label: 'Users', identityTypes: ['human'] },
      {
        key: 'service',
        label: 'Service accounts',
        identityTypes: ['workload'],
        operations: {
          aggregate: { enabled: true, method: 'GET', path: 'accounts', connection: 'services' },
          create: { enabled: true, method: 'POST', path: 'accounts', connection: 'services' },
        },
      },
    ],
    entitlements: [
      {
        key: 'group',
        label: 'Groups',
        accountTypes: ['service'],
        accountOperations: {
          service: {
            assign: {
              enabled: true,
              method: 'POST',
              path: 'permissions/{entitlementId}/{externalId}',
              connection: 'services',
            },
            unassign: {
              enabled: true,
              method: 'DELETE',
              path: 'permissions/{entitlementId}/{externalId}',
              connection: 'services',
            },
          },
        },
      },
    ],
  },
});
test('identity and entitlement compatibility are independent and unknown types fail closed', () => {
  const c = config();
  assert.equal(accountAcceptsIdentity(c, 'service', 'human'), false);
  assert.equal(accountAcceptsIdentity(c, 'service', 'workload'), true);
  assert.equal(entitlementAcceptsAccount(c, 'group', 'user'), false);
  assert.equal(entitlementAcceptsAccount(c, 'group', 'service'), true);
  assert.equal(entitlementAcceptsAccount(c, 'unknown', 'service'), false);
  assert.equal(accountAcceptsIdentity({}, 'user', 'human'), true);
  assert.throws(
    () =>
      validateRemoteConfig('webservices', {
        ...c,
        objectTypes: {
          ...c.objectTypes,
          entitlements: [{ key: 'group', label: 'Groups', accountTypes: ['unknown'] }],
        },
      }),
    /compatible/,
  );
});
test('typed aggregation, creation and membership use the selected connection without leaking default credentials', async () => {
  const requests: string[] = [];
  const connector = new WebServicesConnector(config(), {
    tenant: 'tenant',
    actor: 'test',
    secret: 'do-not-forward',
    transport: async (url, init) => {
      requests.push(String(url));
      assert.equal(new Headers(init?.headers).has('Authorization'), false);
      if (init?.method === 'GET')
        return Response.json({
          accounts: [{ externalId: 'a', username: 'robot', status: 'active', attributes: {} }],
          authorizations: [],
          memberships: [],
        });
      return Response.json({ id: 'a' });
    },
  });
  assert.equal((await collectInventory(connector)).accounts[0].accountType, 'service');
  let markers = 0;
  await connector.provision({
    action: 'create',
    accountType: 'service',
    externalId: null,
    attributes: {},
    beforeSend: async () => {
      markers++;
    },
  });
  await connector.provision({
    action: 'assign',
    accountType: 'service',
    entitlementType: 'group',
    externalId: 'a/b',
    entitlementId: 'read',
    attributes: {},
  });
  assert.equal(markers, 1);
  assert.deepEqual(requests, [
    'https://services.example.com/v2/accounts',
    'https://services.example.com/v2/accounts',
    'https://services.example.com/v2/permissions/read/a%2Fb',
  ]);
  await assert.rejects(
    connector.provision({
      action: 'assign',
      accountType: 'user',
      externalId: 'person',
      entitlementId: 'read',
      attributes: {},
    }),
    /cannot be assigned/,
  );
});
test('named connection confinement, unknown references and destination changes are rejected', async () => {
  const c = config();
  c.objectTypes!.accounts[1].operations!.create!.path = 'https://other.example.com/accounts';
  assert.throws(() => validateRemoteConfig('webservices', c), /configured base URL/);
  c.objectTypes!.accounts[1].operations!.create!.path = 'accounts';
  c.objectTypes!.accounts[1].operations!.create!.connection = 'missing';
  assert.throws(() => validateRemoteConfig('webservices', c), /Unknown operation connection/);
  assert.throws(
    () => validateNamedConnectionChanges('tenant', config(), { ...config(), connections: {} }),
    /cannot change/,
  );
  const connector = new WebServicesConnector(config(), {
    tenant: 'tenant',
    actor: 'test',
    secret: '',
    transport: async () => {
      throw new Error('service unavailable');
    },
  });
  await assert.rejects(collectInventory(connector), /Application request failed/);
});
test('non-human source preparation selects only its configured native account type and permits missing email', async () => {
  const app = {
    authoritativeSource: {
      identityType: 'workload',
      accountType: 'service',
      displayNamePath: ['name'],
      emailPath: ['email'],
    },
  } as Application;
  const result = await new AuthoritativeSources().prepare(
    'tenant',
    'test',
    app,
    [
      {
        accountType: 'user',
        externalId: 'same',
        username: 'person',
        status: 'active',
        attributes: { name: 'Person' },
      },
      {
        accountType: 'service',
        externalId: 'same',
        username: 'robot',
        status: 'active',
        attributes: { name: 'Robot' },
      },
    ],
    null,
  );
  assert.equal(result!.records.length, 1);
  assert.equal(result!.records[0].displayName, 'Robot');
  assert.equal(result!.records[0].email, null);
});
test('accountability requires an active person or tenant-local workgroup and cannot self-reference', async () => {
  const manager = {
    findOneBy: async (entity: unknown, where: { tenantId: string; id?: string }) => {
      assert.equal(where.tenantId, 'tenant');
      return entity === Identity
        ? { id: 'owner', kind: 'human', status: 'active' }
        : entity === IdentityType
          ? { category: 'person' }
          : null;
    },
    existsBy: async () => false,
  } as any;
  await validateIdentityOwnership(
    manager,
    'tenant',
    { id: 'robot', ownerIdentityId: 'owner' },
    { requireOwner: true, category: 'workload' },
  );
  await assert.rejects(
    validateIdentityOwnership(
      manager,
      'tenant',
      { id: 'robot' },
      { requireOwner: true, category: 'workload' },
    ),
    /requires an accountable owner/,
  );
  await assert.rejects(
    validateIdentityOwnership(
      manager,
      'tenant',
      { id: 'robot', ownerIdentityId: 'robot' },
      { requireOwner: true, category: 'workload' },
    ),
    /cannot own itself/,
  );
  await assert.rejects(
    validateIdentityOwnership(
      manager,
      'tenant',
      { ownerWorkgroupId: 'outside-tenant' },
      { requireOwner: true, category: 'workload' },
    ),
    /not found/,
  );
});
