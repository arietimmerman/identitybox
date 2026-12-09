import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validatePolicyConfiguration } from '../../src/modules/provisioning/provisioning.policy';
import {
  defaultAccountType,
  resolveProvisioningPolicy,
  lifecyclePolicies,
  resolveLifecyclePolicy,
} from '../../src/contracts/provisioning-policies';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import {
  queueRequestFulfillment,
  desiredAuthorizations,
} from '../../src/modules/provisioning/access-fulfillment';

const config = {
  defaultAccountType: 'user',
  accountPolicies: [
    {
      accountType: 'user',
      enabled: true,
      mappings: { update: [{ target: 'regular', transforms: [], missing: 'skip' as const }] },
    },
    {
      accountType: 'admin',
      enabled: true,
      mappings: { update: [{ target: 'administrator', transforms: [], missing: 'skip' as const }] },
    },
  ],
  lifecyclePolicies: [],
  attributeSyncPolicies: [],
};
test('account policies use account mappings across identity types without falling back across account types', () => {
  validatePolicyConfiguration(config);
  assert.equal(defaultAccountType(config), 'user');
  assert.equal(
    resolveProvisioningPolicy(config, 'human', 'admin')?.mappings?.update?.[0].target,
    'administrator',
  );
  assert.equal(resolveProvisioningPolicy(config, 'robot', 'admin')?.enabled, true);
  assert.equal(resolveProvisioningPolicy(config, 'robot', 'user')?.enabled, true);
  assert.equal(resolveProvisioningPolicy(config, 'human', 'unconfigured'), undefined);
});
test('policy configurations reject duplicate pairs and lifecycle rules for a different account type', () => {
  for (const invalid of [
    {
      defaultAccountType: 'user',
      accountPolicies: [config.accountPolicies[0], config.accountPolicies[0]],
      lifecyclePolicies: [],
      attributeSyncPolicies: [],
    },
    {
      defaultAccountType: 7,
      accountPolicies: [],
      lifecyclePolicies: [],
      attributeSyncPolicies: [],
    },
    { ...config, accountPolicies: [{ enabled: true }] },
    {
      ...config,
      accountPolicies: [{ accountType: 'user', enabled: false, identityType: 'human' }],
    },
  ])
    assert.throws(() => validatePolicyConfiguration(invalid));
});
test('background refresh queues independent enabled policies and executes the selected mappings', async () => {
  const queued: any[] = [],
    evaluated: string[] = [];
  const stop = new Error('stop before connector write');
  const service = new Provisioning(
    {} as any,
    {
      evaluate: async (_tenant: string, _actor: string, _input: unknown, mappings: any[]) => {
        evaluated.push(mappings[0].target);
        throw stop;
      },
    } as any,
    {} as any,
  );
  const app = {
    id: 'app',
    status: 'active',
    connectorType: 'scim',
    connectorConfig: {
      objectTypes: {
        accounts: [
          { key: 'user', label: 'Users' },
          { key: 'admin', label: 'Administrators' },
        ],
        entitlements: [{ key: 'group', label: 'Groups' }],
      },
    },
    provisioningPolicy: config,
  } as any;
  const identity = { id: 'person', kind: 'human', status: 'active', attributes: {} } as any;
  await service.queueBatchIn(
    { insert: async (_entity: unknown, items: any[]) => queued.push(...items) } as any,
    'tenant',
    [app],
    [identity, { ...identity, id: 'robot', kind: 'robot' }],
    { type: 'attribute_sync', sourceId: 'refresh', reason: 'Identity refresh' },
  );
  assert.deepEqual(
    queued.map((row) => [row.identityId, row.payload.accountType]),
    [
      ['person', 'user'],
      ['robot', 'user'],
      ['person', 'admin'],
      ['robot', 'admin'],
    ],
  );
  for (const accountType of ['user', 'admin'])
    await assert.rejects(
      (service as any).execute(
        'tenant',
        app,
        identity,
        { id: accountType, accountType },
        { action: 'update', origin: { type: 'attribute_sync' }, payload: { accountType } },
      ),
      stop,
    );
  assert.deepEqual(evaluated, ['regular', 'administrator']);
});
test('a role request splits the same entitlement into separate target account operations', async () => {
  const queued: any[] = [];
  const m = {
    query: async () => [
      { id: 'entitlement', application_id: 'app', account_type: 'user' },
      { id: 'entitlement', application_id: 'app', account_type: 'admin' },
    ],
    findOneByOrFail: async () => ({ id: 'app', provisioningPolicy: config }),
    findBy: async () => [{ id: 'entitlement' }],
    create: (_entity: unknown, value: unknown) => value,
    save: async (_entity: unknown, value: unknown) => queued.push(value),
  } as any;
  await queueRequestFulfillment(m, 'tenant', {
    id: 'request',
    identityId: 'person',
    targetType: 'role',
    targetId: 'role',
    action: 'grant',
  } as any);
  assert.deepEqual(queued.map((row) => row.payload.accountType).sort(), ['admin', 'user']);
  assert.ok(
    queued.every(
      (row) => row.payload.authorizationIds[0] === 'entitlement' && row.requestItemId === 'request',
    ),
  );
});
test('intended access filtering passes the selected account type through to PostgreSQL', async () => {
  let parameters: unknown[] = [];
  const ids = await desiredAuthorizations(
    {
      query: async (_sql: string, args: unknown[]) => {
        parameters = args;
        return [{ id: 'entitlement' }];
      },
    } as any,
    'tenant',
    'person',
    'app',
    'admin',
  );
  assert.equal(parameters[3], 'admin');
  assert.deepEqual(ids, ['entitlement']);
});

test('legacy policy fields are rejected instead of converted', () => {
  for (const invalid of [
    { enabled: true, accountType: 'user' },
    { policies: [] },
    { ...config, statusActions: { active: 'enable' } },
    { ...config, accountPolicies: [{ ...config.accountPolicies[0], identityType: 'human' }] },
  ])
    assert.throws(() => validatePolicyConfiguration(invalid));
});
