import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';

test('approval queue scopes search and counts to the active approver and pages before hydrating context', async () => {
  const queries: { sql: string; args: unknown[] }[] = [];
  const service = new AccessRequests(
    {
      run: async (tenant: string, _r: unknown, work: Function, actor: string) => {
        assert.equal(tenant, 'tenant');
        assert.equal(actor, 'user');
        return work({
          query: async (sql: string, args: unknown[]) => {
            queries.push({ sql, args });
            return sql.startsWith('SELECT count')
              ? [{ pending: 40, total: 26 }]
              : [{ id: 'mine', requestId: 'request', itemId: 'item' }];
          },
        });
      },
    } as any,
    {} as any,
    {} as any,
  );
  service.requester = (async () => ({ id: 'self' })) as any;
  service.detail = (async (_m: unknown, tenant: string, requestId: string, identity: string) => {
    assert.deepEqual([tenant, requestId, identity], ['tenant', 'request', 'self']);
    return {
      id: 'request',
      items: [
        { id: 'item', approvals: [{ id: 'mine' }, { id: 'other' }] },
        { id: 'unrelated', approvals: [] },
      ],
    };
  }) as any;
  const result = await service.approvalQueue('tenant', 'user', 'Payroll', 25);
  assert.equal(result.pending, 40);
  assert.equal(result.total, 26);
  assert.equal(result.limit, 25);
  assert.equal(result.items[0].items.length, 1);
  assert.deepEqual(result.items[0].items[0].approvals, [{ id: 'mine' }]);
  assert.equal(result.items[0].requestId, 'request');
  for (const query of queries) {
    assert.match(query.sql, /a.tenant_id=\$1 AND a.approver_identity_id=\$2/);
    assert.match(query.sql, /a.step_index=i.current_step/);
    assert.match(query.sql, /q.status='pending'/);
    assert.deepEqual(query.args.slice(0, 3), ['tenant', 'self', 'Payroll']);
  }
  assert.match(queries[1].sql, /LIMIT 25 OFFSET \$4/);
  assert.equal(queries[1].args[3], 25);
  for (const [search, offset] of [
    ['x'.repeat(201), 0],
    ['', -1],
    ['', 1.5],
  ] as const)
    await assert.rejects(
      service.approvalQueue('tenant', 'user', search, offset),
      /Invalid approval/,
    );
});
