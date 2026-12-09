import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import { AccessRequestsController } from '../../src/modules/access-requests/access-requests.operations';
import {
  AccessApproval,
  AccessRequestItem,
} from '../../src/modules/access-requests/access-request.entities';
import { AuthGuard } from '../../src/modules/authentication/auth.guard';

function fixture(viewer: { identityId: string | null; isAdmin: boolean }, status = 'pending') {
  let readDetail = false;
  const approval = {
    id: 'approval',
    itemId: 'item',
    approverIdentityId: 'reviewer',
    status,
    stepIndex: 0,
  };
  const item = { id: 'item', requestId: 'request', status: 'pending', currentStep: 0 };
  const manager = {
    findOneBy: async (entity: unknown, where: unknown) => {
      assert.deepEqual(where, {
        tenantId: 'tenant',
        id: entity === AccessApproval ? 'approval' : 'item',
      });
      assert.ok(entity === AccessApproval || entity === AccessRequestItem);
      return entity === AccessApproval ? approval : item;
    },
    query: async (sql: string, params: unknown[]) => {
      assert.match(sql, /platform_is_admin\(u.tenant_id,u.id\)/);
      assert.match(sql, /i.tenant_id=u.tenant_id/);
      assert.match(sql, /i.status='active'/);
      assert.match(sql, /u.tenant_id=\$1 AND u.id=\$2/);
      assert.deepEqual(params, ['tenant', 'user']);
      return [viewer];
    },
  };
  const service = new AccessRequests(
    {
      run: async (tenant: string, _id: unknown, work: (m: unknown) => unknown, actor: string) => {
        assert.equal(tenant, 'tenant');
        assert.equal(actor, 'user');
        return work(manager);
      },
    } as any,
    {} as any,
    {} as any,
  );
  service.detail = (async (
    _m: unknown,
    tenant: string,
    id: string,
    _identity: string,
    admin: boolean,
  ) => {
    readDetail = true;
    assert.equal(tenant, 'tenant');
    assert.equal(id, 'request');
    assert.equal(admin, true);
    return {
      id: 'request',
      status: 'pending',
      items: [
        { id: 'item', approvals: [approval, { id: 'someone-else' }] },
        { id: 'other-item', approvals: [] },
      ],
    };
  }) as any;
  return { service, item, readDetail: () => readDetail };
}

test('direct approval reads require authentication and delegate with the authenticated actor', async () => {
  assert.deepEqual(Reflect.getMetadata('__guards__', AccessRequestsController), [AuthGuard]);
  const controller = new AccessRequestsController({
    approvalDetail: async (...args: unknown[]) => {
      assert.deepEqual(args, ['tenant', 'user', 'approval']);
      return { id: 'approval' };
    },
  } as any);
  assert.deepEqual(
    await controller.approvalDetail('tenant', { userId: 'user' } as any, 'approval'),
    { id: 'approval' },
  );
});

test('assigned approvers can view and decide only their active pending item', async () => {
  for (const status of ['pending', 'waiting', 'approved', 'rejected', 'skipped']) {
    const { service } = fixture({ identityId: 'reviewer', isAdmin: false }, status);
    const result = await service.approvalDetail('tenant', 'user', 'approval');
    assert.equal(result.canDecide, status === 'pending');
    assert.equal(result.requestId, 'request');
    assert.deepEqual(
      result.items.map((i) => i.id),
      ['item'],
    );
    assert.deepEqual(
      result.items[0].approvals.map((a) => a.id),
      ['approval'],
    );
  }
  const { service, item } = fixture({ identityId: 'reviewer', isAdmin: false });
  item.status = 'cancelled';
  assert.equal((await service.approvalDetail('tenant', 'user', 'approval')).canDecide, false);
});

test('tenant administrators can inspect another approver item without a governed identity and cannot decide it', async () => {
  const { service } = fixture({ identityId: null, isAdmin: true });
  const result = await service.approvalDetail('tenant', 'user', 'approval');
  assert.equal(result.id, 'approval');
  assert.equal(result.canDecide, false);
});

test('other users receive an access warning before request contents are loaded', async () => {
  for (const identityId of ['requester', 'recipient', null]) {
    const { service, readDetail } = fixture({ identityId, isAdmin: false });
    await assert.rejects(
      service.approvalDetail('tenant', 'user', 'approval'),
      (e: any) => e.getStatus() === 403 && /do not have access/.test(e.message),
    );
    assert.equal(readDetail(), false);
  }
});

test('unknown and cross-tenant approval IDs are not disclosed', async () => {
  const service = new AccessRequests(
    {
      run: async (_tenant: string, _id: unknown, work: (m: unknown) => unknown) =>
        work({
          findOneBy: async (_entity: unknown, where: unknown) => {
            assert.deepEqual(where, { tenantId: 'tenant', id: 'foreign' });
            return null;
          },
        }),
    } as any,
    {} as any,
    {} as any,
  );
  await assert.rejects(
    service.approvalDetail('tenant', 'user', 'foreign'),
    (e: any) => e.getStatus() === 404,
  );
});
