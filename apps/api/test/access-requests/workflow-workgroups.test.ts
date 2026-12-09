import { AccessRequestConfiguration } from '../../src/modules/access-requests/access-request-configuration.service';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import { validateStep, type Step } from '../../src/modules/access-requests/access-requests.policy';
import { Identity } from '../../src/modules/identities/identity.entity';
import { Workgroup, WorkgroupMember } from '../../src/modules/workgroups/workgroup.entities';
import { AccessRequestItem } from '../../src/modules/access-requests/access-request.entities';

const service = () => new AccessRequests({} as any, {} as any, {} as any);

test('approval and notification steps validate workgroup IDs', () => {
  for (const type of ['approval', 'notification']) {
    const step = (id: unknown) =>
      type === 'approval'
        ? {
            type,
            mode: 'parallel',
            parallelPolicy: 'first',
            approvers: [{ type: 'workgroup', workgroupId: id }],
          }
        : { type, recipients: [{ type: 'workgroup', workgroupId: id }] };
    assert.doesNotThrow(() => validateStep(step(randomUUID()) as Step));
    for (const id of [undefined, '', 'invalid'])
      assert.throws(() => validateStep(step(id) as Step), /Invalid .* recipient/);
  }
});

function fixture() {
  const tenant = randomUUID(),
    group = randomUUID(),
    requester = randomUUID(),
    subject = randomUUID();
  const members = Array.from({ length: 1002 }, () => randomUUID()).sort();
  const eligible = new Set<string>([members[1], members[600], members[1001]]);
  const batches: string[][] = [];
  const manager = {
    existsBy: async (entity: unknown, where: any) => {
      assert.equal(entity, Workgroup);
      assert.equal(where.tenantId, tenant);
      return where.id === group;
    },
    findOneBy: async (entity: unknown, where: any) => {
      assert.equal(entity, Identity);
      assert.deepEqual(where, { tenantId: tenant, id: subject });
      return { id: subject, managerId: members[1] };
    },
    find: async (entity: unknown, options: any) => {
      assert.equal(entity, WorkgroupMember);
      assert.deepEqual(options.where, { tenantId: tenant, workgroupId: group });
      assert.deepEqual(options.order, { identityId: 'ASC' });
      return members.map((identityId) => ({ identityId }));
    },
    query: async (sql: string, args: any[]) => {
      assert.match(sql, /u.identity_id=i.id/);
      assert.match(sql, /platform_user_enabled/);
      assert.match(sql, /i.status='active'/);
      assert.match(sql, /u.tenant_id=i.tenant_id/);
      assert.deepEqual([args[0], args[2], args[3]], [tenant, requester, subject]);
      batches.push(args[1]);
      return args[1].filter((id: string) => eligible.has(id)).map((id: string) => ({ id }));
    },
  };
  return {
    tenant,
    group,
    requester,
    subject,
    members,
    eligible,
    batches,
    manager,
    item: Object.assign(new AccessRequestItem(), { identityId: subject }),
  };
}

test('workgroups resolve eligible linked logins in bounded batches and deduplicate explicit approvers', async () => {
  const f = fixture();
  const result = await service().resolvedApprovers(
    f.manager as any,
    f.tenant,
    f.item,
    f.requester,
    {
      type: 'approval',
      mode: 'serial',
      approvers: [
        { type: 'identity', identityId: f.members[600] },
        { type: 'workgroup', workgroupId: f.group },
        { type: 'manager' },
      ],
    },
  );
  assert.deepEqual(result, [f.members[600], f.members[1], f.members[1001]]);
  assert.ok(f.batches.every((batch) => batch.length <= 500));
  assert.equal(f.batches.length, 5);
});

test('missing workgroups and groups without eligible members fail closed even alongside an eligible identity', async () => {
  const f = fixture();
  const workflow = (workgroupId: string): Extract<Step, { type: 'approval' }> => ({
    type: 'approval',
    mode: 'parallel',
    parallelPolicy: 'all',
    approvers: [
      { type: 'identity', identityId: f.members[1] },
      { type: 'workgroup', workgroupId },
    ],
  });
  await assert.rejects(
    service().resolvedApprovers(
      f.manager as any,
      f.tenant,
      f.item,
      f.requester,
      workflow(randomUUID()),
    ),
    /workgroup not found/,
  );
  const originalQuery = f.manager.query;
  f.manager.query = async (sql, args) => (args[1].length === 1 ? originalQuery(sql, args) : []);
  await assert.rejects(
    service().resolvedApprovers(f.manager as any, f.tenant, f.item, f.requester, workflow(f.group)),
    /no eligible approver/,
  );
});

test('workflow saving rejects workgroups outside the tenant before writing', async () => {
  let writes = 0;
  const s = new AccessRequestConfiguration({} as any);
  s.run = async (_tenant, _actor, work) =>
    work({
      existsBy: async (_entity: unknown, where: any) => {
        assert.equal(where.tenantId, 'tenant');
        return false;
      },
      save: async () => {
        writes++;
      },
    } as any);
  await assert.rejects(
    s.workflowSave('tenant', 'actor', {
      name: 'Review',
      steps: [
        {
          type: 'approval',
          mode: 'serial',
          approvers: [{ type: 'workgroup', workgroupId: randomUUID() }],
        },
        { type: 'notification', recipients: [{ type: 'requester' }] },
      ],
    }),
    /workgroup not found/,
  );
  assert.equal(writes, 0);
});

test('workgroup notifications combine and deduplicate recipients in the tenant', async () => {
  const f = fixture();
  const originalFind = f.manager.find;
  const manager = {
    ...f.manager,
    find: async (entity: unknown, options: any) => {
      if (entity === WorkgroupMember) return originalFind(entity, options);
      assert.equal(entity, Identity);
      assert.equal(options.where.tenantId, f.tenant);
      assert.equal(options.where.status, 'active');
      const ids = options.where.id.value;
      assert.equal(ids.length, f.members.length + 1);
      assert.equal(new Set(ids).size, ids.length);
      assert.ok(ids.includes(f.subject));
      return [{ id: f.members[1] }];
    },
  };
  const recipients = await service().recipients(
    manager as any,
    f.tenant,
    f.item,
    f.requester,
    {
      type: 'notification',
      recipients: [
        { type: 'workgroup', workgroupId: f.group },
        { type: 'identity', identityId: f.members[1] },
        { type: 'subject' },
      ],
    },
    [],
  );
  assert.deepEqual(recipients, [{ id: f.members[1] }]);
});
