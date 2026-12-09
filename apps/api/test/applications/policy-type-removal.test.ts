import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Applications } from '../../src/modules/applications/applications.service';
import type { ApplicationBody } from '../../src/modules/applications/applications.dto';
import type { PolicyConfiguration } from '../../src/contracts/provisioning-policies';

function fixture(policy: PolicyConfiguration, used = false) {
  const config = {
    delimiter: ',',
    idColumn: 'id',
    usernameColumn: 'name',
    groupsColumn: 'groups',
    groupSeparator: '|',
    objectTypes: {
      accounts: [
        { key: 'user', label: 'Users' },
        { key: 'admin', label: 'Administrators' },
      ],
      entitlements: [{ key: 'group', label: 'Groups' }],
    },
  };
  const app = {
    id: 'app',
    version: 1,
    name: 'Directory',
    status: 'active',
    connectorType: 'csv',
    connectorConfig: config,
    provisioningPolicy: policy,
  };
  const service = new Applications(
    {
      run: async (_tenant: string, _id: string, work: any) =>
        work({
          findOne: async () => structuredClone(app),
          query: async () => [{ used }],
          save: async (_entity: unknown, value: unknown) => value,
        }),
    } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  const body: ApplicationBody = {
    name: 'Directory',
    status: 'active',
    connectorType: 'csv',
    missingAccountAction: 'keep',
    version: 1,
    connectorConfig: {
      ...config,
      objectTypes: { ...config.objectTypes, accounts: config.objectTypes.accounts.slice(0, 1) },
    },
  };
  return () => service.save('tenant', 'actor', body, 'app');
}

test('removing an unused account type removes its disabled policy and preserves other policies', async () => {
  const retained = { accountType: 'user', enabled: false };
  const save = fixture({
    defaultAccountType: 'user',
    accountPolicies: [
      retained,
      {
        accountType: 'admin',
        enabled: false,
        mappings: { update: [{ target: 'displayName', transforms: [], missing: 'skip' }] },
      },
    ],
    lifecyclePolicies: [],
    attributeSyncPolicies: [],
  });
  const app = await save();
  assert.deepEqual(app.provisioningPolicy.accountPolicies, [retained]);
});

test('account type removal still protects enabled provisioning, routing, lifecycle and inventory references', async () => {
  for (const config of [
    {
      defaultAccountType: 'user',
      accountPolicies: [{ accountType: 'admin', enabled: true }],
      lifecyclePolicies: [],
      attributeSyncPolicies: [],
    },
    {
      defaultAccountType: 'admin',
      accountPolicies: [{ accountType: 'admin', enabled: false }],
      lifecyclePolicies: [],
      attributeSyncPolicies: [],
    },
    {
      defaultAccountType: 'user',
      accountPolicies: [{ accountType: 'admin', enabled: false }],
      lifecyclePolicies: [
        {
          identityType: 'human',
          accountType: 'admin',
          enabled: false,
          rules: [{ toStatus: 'inactive', action: 'disable' as const }],
        },
      ],
      attributeSyncPolicies: [],
    },
  ])
    await assert.rejects(fixture(config), /provisioning account type/);
  await assert.rejects(
    fixture(
      {
        defaultAccountType: 'user',
        accountPolicies: [{ accountType: 'admin', enabled: false }],
        lifecyclePolicies: [],
        attributeSyncPolicies: [],
      },
      true,
    ),
    /existing inventory/,
  );
});
