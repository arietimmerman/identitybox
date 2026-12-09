import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compilePolicies,
  emptyPolicyConfiguration,
  PolicyConfiguration,
} from '../../src/contracts/provisioning-policies';
import { validatePolicyConfiguration } from '../../src/modules/provisioning/provisioning.policy';
import { validatePolicyReferences } from '../../src/modules/provisioning/policy-references';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';

test('compiled policies are an isolated immutable snapshot with explicit empty behavior', () => {
  const config: PolicyConfiguration = {
    ...emptyPolicyConfiguration(),
    accountPolicies: [{ accountType: 'user', enabled: true }],
    lifecyclePolicies: [
      {
        identityType: 'human',
        accountType: 'user',
        enabled: true,
        rules: [{ toStatus: 'inactive', action: 'disable' }],
      },
    ],
  };
  validatePolicyConfiguration(config);
  const resolver = compilePolicies(config);
  config.accountPolicies[0].enabled = false;
  config.lifecyclePolicies[0].rules = [];
  assert.equal(resolver.account('user')?.enabled, true);
  assert.throws(() => {
    resolver.account('user')!.enabled = false;
  });
  assert.equal(
    resolver.lifecycle('human', 'user', {
      fromStatus: 'active',
      toStatus: 'inactive',
      action: 'disable',
    })?.enabled,
    true,
  );
  assert.equal(
    resolver.lifecycle('human', 'user', {
      fromStatus: 'active',
      toStatus: 'inactive',
      action: 'delete',
    }),
    undefined,
  );
  assert.equal(compilePolicies(emptyPolicyConfiguration()).lifecycle('human', 'user'), undefined);
});
test('configuration validates scope and rule limits and rejects old formats', () => {
  validatePolicyConfiguration(emptyPolicyConfiguration());
  for (const bad of [
    {},
    { enabled: true },
    { policies: [] },
    {
      ...emptyPolicyConfiguration(),
      accountPolicies: [{ accountType: 'user', enabled: true, identityType: 'human' }],
    },
    {
      ...emptyPolicyConfiguration(),
      attributeSyncPolicies: [
        {
          accountType: 'user',
          identityType: null,
          mappings: [{ target: 'name', transforms: [], missing: 'skip' }],
          requiredAttributes: [],
        },
      ],
    },
  ])
    assert.throws(() => validatePolicyConfiguration(bad));
  for (const count of [1, 64, 256]) {
    const config: PolicyConfiguration = {
      ...emptyPolicyConfiguration(),
      lifecyclePolicies: Array.from({ length: count }, (_, i) => ({
        identityType: 'type' + i,
        accountType: 'user',
        enabled: false,
        rules: Array.from({ length: 500 }, (_, n) => ({
          fromStatus: 'from' + n,
          toStatus: 'end',
          action: 'disable' as const,
        })),
      })),
    };
    validatePolicyConfiguration(config);
    config.lifecyclePolicies[0].rules.push({ toStatus: 'end', action: 'disable' });
    assert.throws(() => validatePolicyConfiguration(config));
  }
});
test('reference validation loads identity types once and rejects unknown statuses and types', async () => {
  let queries = 0;
  const m = {
    query: async () => {
      queries++;
      return [{ key: 'human', statuses: ['active', 'inactive'] }];
    },
  } as any;
  const app = { connectorConfig: {}, connectorType: null } as any;
  const config: PolicyConfiguration = {
    ...emptyPolicyConfiguration(),
    lifecyclePolicies: [
      {
        identityType: 'human',
        accountType: 'user',
        enabled: false,
        rules: [{ toStatus: 'inactive', action: 'disable' }],
      },
    ],
  };
  await validatePolicyReferences(m, 'tenant', 'actor', app, config);
  assert.equal(queries, 1);
  config.lifecyclePolicies[0].rules[0].toStatus = 'missing';
  await assert.rejects(
    validatePolicyReferences(m, 'tenant', 'actor', app, config),
    /configured identity statuses/,
  );
  config.lifecyclePolicies[0].identityType = 'missing';
  await assert.rejects(
    validatePolicyReferences(m, 'tenant', 'actor', app, config),
    /Identity type not found/,
  );
});
test('full replacement respects optimistic versioning and does not perform a stale save', async () => {
  let saved = false;
  const app = {
    version: 2,
    connectorType: 'scim',
    connectorConfig: {},
    provisioningPolicy: emptyPolicyConfiguration(),
  };
  const service = new Provisioning(
    {
      run: async (_t: any, _r: any, work: any) =>
        work({
          findOne: async () => app,
          save: async () => {
            saved = true;
            return app;
          },
        }),
    } as any,
    {} as any,
    {} as any,
  );
  await assert.rejects(
    service.savePolicy('tenant', 'actor', 'app', {
      policy: emptyPolicyConfiguration(),
      version: 1,
    }),
    /changed/,
  );
  assert.equal(saved, false);
});
