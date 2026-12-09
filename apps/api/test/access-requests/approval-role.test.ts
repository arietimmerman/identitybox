import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import { AccessApproval } from '../../src/modules/access-requests/access-request.entities';

function fixture(assigned = true, targetType = 'role') {
  const queries: { sql: string; params: unknown[] }[] = [];
  const service = new AccessRequests(
    {
      run: async (tenant: string, _id: unknown, work: (m: unknown) => unknown, actor: string) => {
        assert.equal(tenant, 'tenant');
        assert.equal(actor, 'user');
        return work({
          findOneBy: async (entity: unknown, where: any) => {
            assert.equal(where.tenantId, 'tenant');
            return entity === AccessApproval
              ? { approverIdentityId: 'reviewer', itemId: 'item' }
              : { targetType, targetId: 'requested-role' };
          },
          query: async (sql: string, params: unknown[]) => {
            queries.push({ sql, params });
            if (sql.includes('platform_is_admin'))
              return [{ identityId: assigned ? 'reviewer' : 'other', isAdmin: false }];
            if (sql.includes('FROM roles r LEFT'))
              return [{ id: 'requested-role', name: 'Finance' }];
            if (sql.includes('count(*)')) return [{ total: 26 }];
            return [
              {
                id: 'entitlement',
                name: 'Invoices',
                applicationName: 'Finance app',
                includedVia: 'Nested role',
              },
            ];
          },
        });
      },
    } as any,
    {} as any,
    {} as any,
  );
  return { service, queries };
}
test('role inspection denies unrelated viewers before reading role contents', async () => {
  const { service, queries } = fixture(false);
  await assert.rejects(
    service.approvalRole('tenant', 'user', 'approval'),
    (e: any) => e.getStatus() === 403,
  );
  assert.equal(queries.length, 1);
});
test('role inspection only accepts role approval items and valid bounded pages', async () => {
  const { service } = fixture(true, 'authorization');
  await assert.rejects(
    service.approvalRole('tenant', 'user', 'approval'),
    (e: any) => e.getStatus() === 404,
  );
  for (const offset of [-1, 0.5, NaN])
    await assert.rejects(
      service.approvalRole('tenant', 'user', 'approval', '', offset),
      (e: any) => e.getStatus() === 400,
    );
});
test('role inspection derives role from approval, parameterizes search and scopes recursive contents to tenant', async () => {
  const { service, queries } = fixture();
  const result = await service.approvalRole('tenant', 'user', 'approval', 'Finance', 25);
  assert.equal(result.total, 26);
  assert.equal(result.items[0].includedVia, 'Nested role');
  const page = queries.at(-1)!;
  assert.deepEqual(page.params, ['tenant', 'requested-role', 'Finance', 25]);
  assert.match(page.sql, /SELECT \$2::uuid UNION SELECT ri.included_role_id/);
  assert.match(page.sql, /ri.tenant_id=\$1/);
  assert.match(page.sql, /a.tenant_id=\$1/);
  assert.match(page.sql, /app.tenant_id=\$1/);
  assert.match(page.sql, /LIMIT 25 OFFSET \$4/);
});
