import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attributeSyncPolicies,
  updatePolicy,
  compilePolicies,
  type PolicyConfiguration,
} from '../../src/contracts/provisioning-policies';
import { validatePolicyConfiguration } from '../../src/modules/provisioning/provisioning.policy';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import { IdentityConfiguration } from '../../src/modules/identities/identity-configuration.service';
import { IdentityType } from '../../src/modules/identities/identity-configuration.entities';

const rule = (target: string, attribute = 'department') => ({
  target,
  sourcePath: ['identity', 'attributes', attribute],
  transforms: [],
  missing: 'skip' as const,
});
const config: PolicyConfiguration = {
  defaultAccountType: 'user',
  accountPolicies: [
    {
      accountType: 'user',
      enabled: true,
      mappings: { update: [rule('operation'), rule('shared', 'title')] },
    },
  ],
  lifecyclePolicies: [],
  attributeSyncPolicies: [
    {
      identityType: 'human',
      accountType: 'user',
      mappings: [
        { ...rule('department'), enabled: true },
        { ...rule('shared'), enabled: true },
      ],
      requiredAttributes: ['department'],
    },
  ],
};

test('sync and Update mappings combine for updates with explicit policy precedence', () => {
  const policy = updatePolicy(config, 'human', 'user')!;
  assert.deepEqual(
    policy.mappings?.update?.map((r) => r.target),
    ['department', 'operation', 'shared'],
  );
  assert.deepEqual(policy.mappings?.update?.find((r) => r.target === 'shared')?.sourcePath, [
    'identity',
    'attributes',
    'title',
  ]);
  assert.deepEqual(policy.requiredAttributes?.update, ['department']);
  assert.deepEqual(
    updatePolicy(config, 'device', 'user')?.mappings?.update?.map((r) => r.target),
    ['operation', 'shared'],
  );
  assert.equal(updatePolicy(config, 'human', 'admin'), undefined);
});

test('disabled sync omits its fields while enabled sync works independently of provisioning', () => {
  const disabled = structuredClone(config);
  for (const mapping of disabled.attributeSyncPolicies![0].mappings!) mapping.enabled = false;
  assert.deepEqual(
    updatePolicy(disabled, 'human', 'user')?.mappings?.update?.map((r) => r.target),
    ['operation', 'shared'],
  );
  for (const mapping of disabled.attributeSyncPolicies![0].mappings!) mapping.enabled = true;
  disabled.accountPolicies![0].enabled = false;
  const policy = updatePolicy(disabled, 'human', 'user')!;
  assert.equal(policy.enabled, true);
  assert.deepEqual(
    policy.mappings?.update?.map((r) => r.target),
    ['department', 'shared'],
  );
});

test('empty sync is explicit and legacy inputs are rejected', () => {
  assert.deepEqual(attributeSyncPolicies({ ...config, attributeSyncPolicies: [] }), []);
  assert.throws(() => validatePolicyConfiguration({ enabled: true, mappings: { update: [] } }));
  assert.throws(
    () =>
      validatePolicyConfiguration({
        ...config,
        attributeSyncPolicies: [
          ...config.attributeSyncPolicies,
          { identityType: null, accountType: 'user', mappings: [], requiredAttributes: [] },
        ],
      }),
    /overlap/,
  );
});

test('batch sync queues independently enabled scopes once without enabling other identity types', async () => {
  const saved: any[] = [];
  const service = new Provisioning({} as any, {} as any, {} as any);
  const isolated = structuredClone(config);
  isolated.accountPolicies![0].enabled = false;
  await service.queueBatchIn(
    { insert: async (_entity: unknown, values: any[]) => saved.push(...values) } as any,
    'tenant',
    [
      {
        id: 'app',
        status: 'active',
        connectorType: 'scim',
        connectorConfig: {},
        provisioningPolicy: isolated,
      },
    ] as any,
    [
      { id: 'human', kind: 'human' },
      { id: 'device', kind: 'device' },
    ] as any,
    { type: 'attribute_sync', sourceId: 'refresh', reason: 'Refresh' },
  );
  assert.deepEqual(
    saved.map((op) => [op.identityId, op.action, op.payload.accountType]),
    [['human', 'update', 'user']],
  );
});

test('full replacement rejects omitted sync rather than preserving hidden configuration', async () => {
  const service = new Provisioning(
    {
      run: async (_t: any, _a: any, work: any) =>
        work({
          findOne: async () => ({
            id: 'app',
            version: 3,
            connectorType: 'scim',
            connectorConfig: {},
            provisioningPolicy: config,
          }),
        }),
    } as any,
    {} as any,
    {} as any,
  );
  await assert.rejects(
    service.savePolicy('tenant', 'actor', 'app', {
      version: 3,
      policy: { defaultAccountType: 'user', accountPolicies: [], lifecyclePolicies: [] } as any,
    }),
    /attributeSyncPolicies/,
  );
});

test('editing one identity type preserves wildcard sync for other types and other configuration', async () => {
  let saved: any;
  const app: any = {
    id: 'app',
    version: 7,
    connectorConfig: {},
    provisioningPolicy: {
      defaultAccountType: 'user',
      accountPolicies: [{ accountType: 'user', enabled: false }],
      lifecyclePolicies: [
        { identityType: 'human', accountType: 'user', enabled: false, rules: [] },
      ],
      attributeSyncPolicies: [
        {
          identityType: null,
          accountType: 'user',
          mappings: [{ ...rule('old'), enabled: false }],
          requiredAttributes: [],
        },
      ],
    },
  };
  const manager = {
    findOne: async () => ({ key: 'human' }),
    findOneByOrFail: async () => app,
    find: async (entity: unknown) =>
      entity === IdentityType ? [{ key: 'human' }, { key: 'device' }] : [],
  };
  const service = new IdentityConfiguration(
    { run: async (_t: unknown, _a: unknown, work: any) => work(manager) } as any,
    {} as any,
    {
      savePolicy: async (_t: unknown, _a: unknown, _id: unknown, body: any) => {
        saved = body;
        app.provisioningPolicy = body.policy;
      },
    } as any,
  );
  await service.saveSyncConfiguration('tenant', 'actor', 'human', 'app', {
    version: 7,
    accountType: 'user',
    rules: [{ ...rule('new'), enabled: false }],
    requiredAttributes: [],
  });
  assert.equal(saved.version, 7);
  assert.equal(
    saved.policy.attributeSyncPolicies.find((p: any) => p.identityType === 'device').mappings[0]
      .target,
    'old',
  );
  assert.equal(
    saved.policy.attributeSyncPolicies.find((p: any) => p.identityType === 'human').mappings[0]
      .target,
    'new',
  );
  assert.deepEqual(saved.policy.lifecyclePolicies, [
    { identityType: 'human', accountType: 'user', enabled: false, rules: [] },
  ]);
});

test('attribute impact includes named inputs and provisioning action targets without exposing connector configuration', async () => {
  const { Application } = await import('../../src/modules/applications/application.entity');
  const { IdentityAttributeMapping } = await import(
    '../../src/modules/identities/identity-configuration.entities'
  );
  const manager = {
    findOne: async () => ({ key: 'human' }),
    find: async (entity: unknown) => {
      if (entity === IdentityAttributeMapping)
        return [
          {
            applicationId: 'app',
            rules: [{ ...rule('department'), sourcePath: ['attributes', 'dept'] }],
          },
        ];
      if (entity === Application)
        return [
          {
            id: 'app',
            name: 'Directory',
            status: 'active',
            connectorConfig: { secret: 'never exposed' },
            provisioningPolicy: {
              defaultAccountType: 'user',
              accountPolicies: [
                { accountType: 'user', enabled: true, mappings: { create: [rule('division')] } },
              ],
              lifecyclePolicies: [],
              attributeSyncPolicies: [
                {
                  identityType: 'human',
                  accountType: 'user',
                  mappings: [
                    {
                      ...rule('displayName'),
                      inputs: [{ name: 'title', sourcePath: ['identity', 'attributes', 'title'] }],
                      enabled: false,
                    },
                  ],
                  requiredAttributes: [],
                },
              ],
            },
          },
        ];
      return [];
    },
  };
  const service = new IdentityConfiguration(
    { run: async (_t: unknown, _a: unknown, work: any) => work(manager) } as any,
    {} as any,
    {} as any,
  );
  const flows = await service.attributeFlows('tenant', 'actor', 'human');
  assert.deepEqual(
    flows.targets.map((target) => [
      target.operation,
      target.path,
      target.attributes,
      target.enabled,
    ]),
    [
      ['Attribute sync', 'displayName', ['department', 'title'], false],
      ['Create policy', 'division', ['department'], true],
    ],
  );
  assert.equal(flows.sources[0].path, 'attributes/dept');
  assert.equal(JSON.stringify(flows).includes('never exposed'), false);
});

test('individual disabled targets omit both fields and required checks while siblings remain enabled', () => {
  const independent = structuredClone(config);
  independent.accountPolicies![0].enabled = false;
  independent.attributeSyncPolicies![0].mappings![0].enabled = false;
  const policy = updatePolicy(independent, 'human', 'user')!;
  assert.deepEqual(
    policy.mappings!.update!.map((mapping) => mapping.target),
    ['shared'],
  );
  assert.deepEqual(policy.requiredAttributes!.update, []);
  assert.equal(
    policy.mappings!.update![0].enabled,
    undefined,
    'execution rules contain no sync configuration flags',
  );
  assert.equal(independent.attributeSyncPolicies![0].mappings![1].enabled, true);
});

test('sync rejects scope switches and missing or invalid per-target switches', () => {
  const scope = { identityType: null, accountType: 'user', mappings: [], requiredAttributes: [] };
  for (const invalid of [
    { ...scope, enabled: true },
    { ...scope, mappings: [rule('missing')] },
    { ...scope, mappings: [{ ...rule('bad'), enabled: 'false' }] },
  ])
    assert.throws(() =>
      validatePolicyConfiguration({ ...config, attributeSyncPolicies: [invalid] }),
    );
});

test('disabled draft preview evaluates only the supplied target without provisioning writes', async () => {
  let evaluated: any;
  const identity = {
    id: 'identity',
    kind: 'human',
    attributes: { department: 'Finance' },
    displayName: 'Person',
    email: null,
    status: 'active',
  };
  const service = new IdentityConfiguration(
    {
      run: async (_tenant: unknown, _actor: unknown, work: any) =>
        work({
          findOne: async () => ({ key: 'human' }),
          findOneByOrFail: async (entity: any, where: any) => {
            if (entity.name === 'Identity') {
              assert.equal(where.tenantId, 'tenant');
              assert.equal(where.kind, 'human');
              return identity;
            }
            return { connectorConfig: {} };
          },
        }),
    } as any,
    {
      evaluate: async (...args: any[]) => {
        evaluated = args;
        return { mapped: { department: 'Finance', apiToken: 'secret' } };
      },
    } as any,
    {} as any,
  );
  const result = await service.previewSyncTarget('tenant', 'actor', 'human', 'app', {
    identityId: 'identity',
    accountType: 'user',
    rules: [{ ...rule('department'), enabled: false }],
  });
  assert.deepEqual(evaluated[3], [rule('department')]);
  assert.equal(evaluated[2].identity.attributes.department, 'Finance');
  assert.deepEqual(result.attributes, { department: 'Finance', apiToken: '[redacted]' });
});

test('Update composition retains ordered fallback mappings within each source', () => {
  const ordered = structuredClone(config);
  ordered.attributeSyncPolicies[0].mappings.push({
    ...rule('department', 'fallbackDepartment'),
    enabled: true,
  });
  ordered.accountPolicies[0].mappings!.update!.push(rule('shared', 'fallbackTitle'));
  validatePolicyConfiguration(ordered);
  const resolver = compilePolicies(ordered);
  const resolved = resolver.update('human', 'user')!;
  assert.deepEqual(
    resolved.mappings!.update!.map((entry) => [entry.target, entry.sourcePath!.at(-1)]),
    [
      ['department', 'department'],
      ['department', 'fallbackDepartment'],
      ['operation', 'department'],
      ['shared', 'title'],
      ['shared', 'fallbackTitle'],
    ],
  );
  assert.equal(resolver.update('human', 'user'), resolved);
});
