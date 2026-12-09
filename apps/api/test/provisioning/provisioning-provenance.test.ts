import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { Application } from '../../src/modules/applications/application.entity';
import { Identity } from '../../src/modules/identities/identity.entity';
import { queueAccessFulfillment } from '../../src/modules/provisioning/access-fulfillment';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import { RoleAssignment } from '../../src/modules/roles/role-membership.entities';
import { Roles } from '../../src/modules/roles/roles.service';

const app = Object.assign(new Application(), {
  id: 'app',
  status: 'active',
  connectorType: 'scim',
  connectorConfig: {},
  provisioningPolicy: {
    defaultAccountType: 'user',
    accountPolicies: [{ accountType: 'user', enabled: true }],
    lifecyclePolicies: [],
    attributeSyncPolicies: [],
  },
});
const identity = { id: 'person', kind: 'human', version: 4 } as Identity;
const origin = {
  type: 'attribute_sync' as const,
  sourceId: 'refresh-task',
  reason: 'Identity refresh',
};

test('single and batch provisioning persist the originating cause', async () => {
  const service = new Provisioning({} as any, {} as any, {} as any);
  const saved: any[] = [];
  const m = {
    create: (_: unknown, value: unknown) => value,
    save: async (_: unknown, value: unknown) => {
      saved.push(value);
      return value;
    },
    findOneByOrFail: async () => saved[saved.length - 1],
    insert: async (_: unknown, values: any[]) => saved.push(...values),
  } as any;
  await service.queueIn(m, 'tenant', app, identity, origin);
  await service.queueBatchIn(m, 'tenant', [app], [identity], origin);
  assert.equal(saved.length, 2);
  for (const operation of saved) {
    assert.deepEqual(operation.origin, origin);
    assert.equal(operation.identityId, identity.id);
    assert.equal(operation.action, 'update');
  }
});

for (const source of ['requestItemId', 'certificationItemId'] as const) {
  test(`${source} fulfillment retains its source across application operations`, async () => {
    const saved: any[] = [];
    const m = {
      findOneByOrFail: async () => app,
      findBy: async () => [],
      query: async () => [],
      create: (_: unknown, value: unknown) => value,
      save: async (_: unknown, value: unknown) => saved.push(value),
    } as any;
    await queueAccessFulfillment(
      m,
      'tenant',
      identity.id,
      [
        { id: 'entitlement', application_id: app.id },
        { id: 'other-entitlement', application_id: 'other-app' },
      ],
      { [source]: 'decision', action: 'remove' },
    );
    assert.equal(saved.length, 2);
    for (const op of saved) {
      assert.equal(op.origin.sourceId, 'decision');
      assert.equal(
        op.origin.type,
        source === 'requestItemId' ? 'access_request' : 'certification_decision',
      );
      assert.equal(op[source], 'decision');
    }
  });
}

test('automatic assignment and revocation record role revision and exact assignment IDs', async () => {
  const queued: any[] = [];
  const service = new Roles(
    {} as any,
    { evaluateBatch: async () => ({ person: { matches: true } }) } as any,
    { queueIn: async (...args: any[]) => queued.push(args[4]) } as any,
  );
  const m = {
    find: async (type: unknown) =>
      type === RoleAssignment
        ? [
            {
              id: 'removed-assignment',
              identityId: 'person',
              source: 'assignment-rule',
              status: 'active',
            },
          ]
        : [{ id: 'person', status: 'active' }],
    query: async (sql: string) =>
      sql.includes('role_accepts_identity_type')
        ? [{ id: 'person' }]
        : [{ application_id: app.id }],
    findOneBy: async () => app,
    create: (_: unknown, value: any) => ({ ...value, id: 'new-assignment' }),
    save: async (_: unknown, value: unknown) => value,
  } as any;
  await service.reconcile(m, 'tenant', {
    id: 'role',
    version: 7,
    status: 'active',
    assignmentRule: null,
  } as any);
  assert.deepEqual(queued[0].assignmentIds, ['removed-assignment']);
  assert.equal(queued[0].type, 'automatic_role_assignment');
  assert.equal(queued[0].sourceId, 'role');
  assert.equal(queued[0].sourceVersion, 7);
  m.find = async (type: unknown) =>
    type === RoleAssignment ? [] : [{ id: 'person', status: 'active' }];
  queued.length = 0;
  await service.reconcile(m, 'tenant', {
    id: 'role',
    version: 8,
    status: 'active',
    assignmentRule: { type: 'javascript', code: 'return identity.status === \"active\";' },
  } as any);
  assert.deepEqual(queued[0].assignmentIds, ['new-assignment']);
  assert.equal(queued[0].sourceVersion, 8);
});

test('manual retry preserves original provenance and is attributed to the retry actor', async () => {
  const operation = {
    id: 'operation',
    origin: { ...origin, actor: 'original-actor' },
    status: 'failed',
    payload: {},
  };
  const actors: string[] = [];
  const m = {
    findOneBy: async () => operation,
    save: async () => operation,
    findOneByOrFail: async () => operation,
  };
  const service = new Provisioning(
    {
      run: async (_tenant: string, _request: string, work: any, actor: string) => {
        actors.push(actor);
        return work(m);
      },
    } as any,
    {} as any,
    {} as any,
  );
  const result = await service.retry('tenant', 'retry-actor', 'operation', 'app');
  assert.deepEqual(result.origin, { ...origin, actor: 'original-actor' });
  assert.equal(result.status, 'queued');
  assert.ok(actors.every((actor) => actor === 'retry-actor'));
});
