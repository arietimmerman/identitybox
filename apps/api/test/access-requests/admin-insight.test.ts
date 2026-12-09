import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccessRequestAdminController } from '../../src/modules/access-requests/access-requests.operations';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import { AuthGuard } from '../../src/modules/authentication/auth.guard';
import { TenantAdminGuard } from '../../src/modules/authentication/tenant-admin.guard';

test('administrator inspection requires tenant administration and preserves tenant/actor without identity linking', async () => {
  assert.deepEqual(Reflect.getMetadata('__guards__', AccessRequestAdminController), [
    AuthGuard,
    TenantAdminGuard,
  ]);
  const manager = {};
  const expected = { id: 'request' };
  const controller = new AccessRequestAdminController(
    {
      run: async (tenant: string, actor: string, work: (m: unknown) => unknown) => {
        assert.equal(tenant, 'tenant');
        assert.equal(actor, 'admin');
        return work(manager);
      },
      inspection: async (...args: unknown[]) => {
        assert.deepEqual(args, [manager, 'tenant', 'request']);
        return expected;
      },
    } as unknown as AccessRequests,
    {} as any,
  );
  assert.equal(
    await controller.requestDetail('tenant', { userId: 'admin' } as any, 'request'),
    expected,
  );
});

test('administrator detail never returns a request from another tenant', async () => {
  const service = new AccessRequests({} as any, {} as any, {} as any);
  await assert.rejects(
    service.detail(
      {
        findOneBy: async (_entity: unknown, where: unknown) => {
          assert.deepEqual(where, { tenantId: 'tenant', id: 'foreign-request' });
          return null;
        },
      } as any,
      'tenant',
      'foreign-request',
      '',
      true,
    ),
    /Access request not found/,
  );
});

test('inspection resolves only submitted workflow references within the tenant and retains the snapshot', async () => {
  const service = new AccessRequests({} as any, {} as any, {} as any);
  const steps = [
    {
      type: 'approval',
      mode: 'serial',
      approvers: [
        { type: 'identity', identityId: 'future-person' },
        { type: 'workgroup', workgroupId: 'future-group' },
      ],
    },
  ];
  const saved = { id: 'request', items: [{ workflowId: 'workflow', workflowSteps: steps }] };
  service.detail = (async (...args: unknown[]) => {
    assert.deepEqual(args.slice(1), ['tenant', 'request', '', true]);
    return saved;
  }) as any;
  const inspected = await service.inspection(
    {
      query: async (sql: string, args: unknown[]) => {
        assert.match(sql, /identities WHERE tenant_id=\$1/);
        assert.match(sql, /workgroups WHERE tenant_id=\$1/);
        assert.match(sql, /access_workflows WHERE tenant_id=\$1/);
        assert.deepEqual(args, ['tenant', ['future-person', 'future-group', 'workflow']]);
        return [
          { id: 'future-person', name: 'Future reviewer' },
          { id: 'future-group', name: 'Finance reviewers' },
          { id: 'workflow', name: 'Finance workflow' },
        ];
      },
    } as any,
    'tenant',
    'request',
  );
  assert.equal(inspected.items[0].workflowSteps, steps);
  assert.equal(inspected.referenceNames['future-person'], 'Future reviewer');
  assert.equal(inspected.referenceNames.workflow, 'Finance workflow');
});

test('request detail distinguishes requester and recipient names and emails', async () => {
  const service = new AccessRequests({} as any, {} as any, {} as any);
  const entities: Record<string, unknown[]> = {
    AccessRequestItem: [
      {
        id: 'item',
        identityId: 'recipient',
        targetId: 'role',
        targetType: 'role',
        requestId: 'request',
      },
    ],
    AccessApproval: [],
    Identity: [
      { id: 'requester', displayName: 'Alex', email: 'requester@example.test' },
      { id: 'recipient', displayName: 'Alex', email: 'recipient@example.test' },
    ],
    Role: [{ id: 'role', name: 'Finance' }],
    ProvisioningOperation: [],
  };
  const result = await service.detail(
    {
      findOneBy: async () => ({ id: 'request', requesterIdentityId: 'requester' }),
      find: async (entity: { name: string }, options: any) => {
        assert.equal(options.where.tenantId, 'tenant');
        assert.ok(Object.hasOwn(entities, entity.name), entity.name);
        return entities[entity.name];
      },
    } as any,
    'tenant',
    'request',
    '',
    true,
  );
  assert.equal(result.requesterEmail, 'requester@example.test');
  assert.equal(result.items[0].identityEmail, 'recipient@example.test');
  assert.equal(result.items[0].targetName, 'Finance');
});
