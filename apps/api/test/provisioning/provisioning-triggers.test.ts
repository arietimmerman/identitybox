import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';

function fixture() {
  const evaluated: string[] = [];
  let desired = ['entitlement'];
  const stop = new Error('stop before connector write');
  const service = new Provisioning(
    {
      run: async (_tenant: string, _id: string, work: any) =>
        work({
          query: async () => desired.map((id) => ({ id })),
        }),
    } as any,
    {
      evaluate: async (_tenant: string, _actor: string, _input: any, rules: any[]) => {
        evaluated.push(...rules.map((rule) => rule.target));
        throw stop;
      },
    } as any,
    {} as any,
  );
  const app = {
    id: 'app',
    connectorType: 'scim',
    connectorConfig: {
      objectTypes: {
        accounts: [
          { key: 'user', label: 'Users' },
          { key: 'service', label: 'Service accounts' },
        ],
        entitlements: [{ key: 'group', label: 'Groups' }],
      },
    },
    provisioningPolicy: {
      defaultAccountType: 'user',
      accountPolicies: [
        {
          accountType: 'user',
          enabled: true,
          mappings: Object.fromEntries(
            ['create', 'update', 'enable', 'disable', 'delete'].map((action) => [
              action,
              [{ target: action, transforms: [] }],
            ]),
          ),
        },
      ],
      lifecyclePolicies: [],
      attributeSyncPolicies: [],
    },
  };
  const identity = { id: 'identity', kind: 'human', status: 'active', attributes: {} };
  const execute = (
    action: string,
    origin: string,
    account: any = { id: 'account' },
    payload = {},
  ) =>
    (service as any).execute('tenant', app, identity, account, {
      action,
      origin: { type: origin },
      payload,
    });
  return {
    app,
    evaluated,
    stop,
    execute,
    identity,
    setDesired: (ids: string[]) => {
      desired = ids;
    },
  };
}

test('attribute sync applies Update mappings independently of lifecycle policy', async () => {
  const f = fixture();
  await assert.rejects(f.execute('update', 'attribute_sync'), f.stop);
  assert.deepEqual(f.evaluated, ['update']);
});

test('attribute sync never creates a missing account, including legacy reconciliation jobs', async () => {
  const f = fixture();
  await f.execute('update', 'attribute_sync', null);
  await f.execute('reconcile', 'attribute_sync', null);
  assert.deepEqual(f.evaluated, []);
});

test('access assignment selects Create for a missing account and Update for an existing account', async () => {
  const f = fixture();
  await assert.rejects(f.execute('reconcile', 'automatic_role_assignment', null), f.stop);
  await assert.rejects(f.execute('reconcile', 'automatic_role_assignment'), f.stop);
  assert.deepEqual(f.evaluated, ['create', 'update']);
});

test('access reconciliation does not create accounts without intended access or for inactive identities', async () => {
  const f = fixture();
  f.setDesired([]);
  await f.execute('reconcile', 'role_change', null);
  f.setDesired(['entitlement']);
  f.identity.status = 'inactive';
  await f.execute('reconcile', 'automatic_role_assignment', null);
  assert.deepEqual(f.evaluated, []);
});

for (const action of ['enable', 'disable', 'delete']) {
  test(`${action} applies its own policy and never creates a missing account`, async () => {
    const f = fixture();
    f.app.provisioningPolicy.lifecyclePolicies = [
      {
        identityType: 'human',
        accountType: 'user',
        enabled: true,
        rules: [{ toStatus: 'active', action }],
      },
    ] as any;
    await assert.rejects(
      f.execute(action, 'lifecycle', undefined, { identityStatus: 'active' }),
      f.stop,
    );
    await f.execute(action, 'lifecycle', null, { identityStatus: 'active' });
    assert.deepEqual(f.evaluated, [action]);
  });
}

test('superseded lifecycle operations do not apply an outdated action', async () => {
  const f = fixture();
  await f.execute('disable', 'lifecycle', undefined, { identityStatus: 'inactive' });
  assert.deepEqual(f.evaluated, []);
});

test('lifecycle operations retain their selected account type independently of the access policy', async () => {
  const f = fixture();
  f.app.provisioningPolicy.accountPolicies.push({
    ...f.app.provisioningPolicy.accountPolicies[0],
    accountType: 'service',
  });
  f.app.provisioningPolicy.lifecyclePolicies = [
    {
      identityType: 'human',
      accountType: 'service',
      enabled: true,
      rules: [{ toStatus: 'active', action: 'disable' }],
    },
  ] as any;
  await assert.rejects(
    f.execute(
      'disable',
      'lifecycle',
      { id: 'service-account', accountType: 'service' },
      { identityStatus: 'active', accountType: 'service', accountId: 'service-account' },
    ),
    f.stop,
  );
  assert.deepEqual(f.evaluated, ['disable']);
  assert.equal('accountType' in f.app.provisioningPolicy, false);
  await assert.rejects(
    f.execute(
      'delete',
      'lifecycle',
      { id: 'other-account' },
      { identityStatus: 'active', accountType: 'removed_type' },
    ),
    /no longer configured/,
  );
});

test('attribute sync and access changes apply independent sync fields plus Update policy fields', async () => {
  const f = fixture();
  (f.app as any).provisioningPolicy = {
    defaultAccountType: 'user',
    accountPolicies: [
      {
        accountType: 'user',
        enabled: true,
        mappings: { update: [{ target: 'update', transforms: [] }] },
      },
    ],
    lifecyclePolicies: [],
    attributeSyncPolicies: [
      {
        identityType: 'human',
        accountType: 'user',
        mappings: [{ target: 'sync', transforms: [], enabled: true }],
        requiredAttributes: [],
      },
    ],
  };
  await assert.rejects(f.execute('update', 'attribute_sync'), f.stop);
  await assert.rejects(f.execute('reconcile', 'automatic_role_assignment'), f.stop);
  assert.deepEqual(f.evaluated, ['sync', 'update', 'sync', 'update']);
});

test('sync-only scopes update existing accounts with provisioning disabled and never create missing accounts', async () => {
  const f = fixture();
  (f.app as any).provisioningPolicy = {
    defaultAccountType: 'user',
    accountPolicies: [],
    lifecyclePolicies: [],
    attributeSyncPolicies: [
      {
        identityType: 'human',
        accountType: 'user',
        mappings: [{ target: 'sync', transforms: [], enabled: true }],
        requiredAttributes: [],
      },
    ],
  };
  await assert.rejects(f.execute('update', 'attribute_sync'), f.stop);
  await f.execute('update', 'attribute_sync', null);
  assert.deepEqual(f.evaluated, ['sync']);
});

test('worker omits disabled targets for refresh and access updates while evaluating enabled siblings', async () => {
  const f = fixture();
  (f.app as any).provisioningPolicy = {
    defaultAccountType: 'user',
    accountPolicies: [
      {
        accountType: 'user',
        enabled: true,
        mappings: { update: [{ target: 'policyField', transforms: [] }] },
      },
    ],
    lifecyclePolicies: [],
    attributeSyncPolicies: [
      {
        identityType: 'human',
        accountType: 'user',
        mappings: [
          { target: 'enabledTarget', transforms: [], enabled: true },
          { target: 'disabledTarget', transforms: [], enabled: false },
        ],
        requiredAttributes: [],
      },
    ],
  };
  await assert.rejects(f.execute('update', 'attribute_sync'), f.stop);
  await assert.rejects(f.execute('reconcile', 'automatic_role_assignment'), f.stop);
  assert.deepEqual(f.evaluated, ['enabledTarget', 'policyField', 'enabledTarget', 'policyField']);
});
