import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import { AccessApproval } from '../../src/modules/access-requests/access-request.entities';

test('decision history is tenant and approver scoped, bounded and excludes other approvals', async () => {
  const approval = { id: 'mine', itemId: 'item', status: 'rejected' };
  const service = new AccessRequests(
    {
      run: async (
        tenant: string,
        _unused: unknown,
        work: (m: unknown) => unknown,
        actor: string,
      ) => {
        assert.equal(tenant, 'tenant');
        assert.equal(actor, 'user');
        return work({
          findAndCount: async (entity: unknown, options: any) => {
            assert.equal(entity, AccessApproval);
            assert.equal(options.where.tenantId, 'tenant');
            assert.equal(options.where.approverIdentityId, 'self');
            assert.equal(options.where.status, 'rejected');
            assert.deepEqual(options.order, { decidedAt: 'DESC', id: 'DESC' });
            assert.equal(options.take, 25);
            assert.equal(options.skip, 25);
            return [[approval], 26];
          },
          findOneBy: async (_entity: unknown, where: unknown) => {
            assert.deepEqual(where, { tenantId: 'tenant', id: 'item' });
            return { id: 'item', requestId: 'request' };
          },
        });
      },
    } as any,
    {} as any,
    {} as any,
  );
  service.requester = (async () => ({ id: 'self' })) as any;
  service.detail = (async () => ({
    id: 'request',
    items: [
      { id: 'item', approvals: [approval, { id: 'other-reviewer' }] },
      { id: 'other-item', approvals: [] },
    ],
  })) as any;
  const result = await service.approvalHistory('tenant', 'user', 'rejected', 25);
  assert.equal(result.total, 26);
  assert.equal(result.items[0].canDecide, false);
  assert.equal(result.items[0].items.length, 1);
  assert.deepEqual(result.items[0].items[0].approvals, [approval]);
  for (const [status, offset] of [
    ['pending', 0],
    ['', -1],
    ['', 1.5],
  ] as const) {
    await assert.rejects(
      service.approvalHistory('tenant', 'user', status, offset),
      (e: any) => e.getStatus() === 400,
    );
  }
});
