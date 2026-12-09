import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  fulfillmentApplications,
  fulfillmentDetail,
  fulfillmentEntitlements,
  fulfillmentPage,
  fulfillmentQueue,
} from '../../src/modules/provisioning/fulfillment-queries';
import { FulfillmentController } from '../../src/modules/provisioning/fulfillment.operations';

const app = '11111111-1111-4111-8111-111111111111';
test('fulfillment queue applies authorized scope to counts and pages without hydrating accounts or payloads', async () => {
  const queries: { sql: string; args: unknown[] }[] = [];
  const manager = {
    query: async (sql: string, args: unknown[]) => {
      queries.push({ sql, args });
      return sql.includes('GROUP BY 1')
        ? [
            { bucket: 'needs_attention', count: 126 },
            { bucket: 'verified', count: 400 },
          ]
        : [{ id: 'operation' }];
    },
  } as any;
  const result = await fulfillmentQueue(manager, 'tenant', 'actor', {
    scope: 'mine',
    group: 'needs_attention',
    applicationId: app,
    search: '50%_!',
    status: 'manual',
    offset: '100',
  });
  assert.equal(result.total, 126);
  assert.equal(result.counts.verified, 400);
  assert.equal(result.counts.in_progress, 0);
  assert.equal(result.offset, 100);
  assert.equal(result.limit, 25);
  assert.deepEqual(result.items, [{ id: 'operation' }]);
  assert.equal(queries.length, 2);
  for (const query of queries) {
    assert.deepEqual(query.args.slice(0, 6), [
      'tenant',
      'actor',
      true,
      '%50!%!_!!%',
      app,
      'manual',
    ]);
    assert.match(query.sql, /p.tenant_id=\$1/);
    assert.match(query.sql, /platform_is_admin\(u.tenant_id,u.id\) AND NOT \$3::boolean/);
    assert.match(query.sql, /me.status='active'/);
    assert.match(query.sql, /w.workgroup_id=p.owner_workgroup_id/);
    assert.match(query.sql, /z.application_id=p.application_id/);
    assert.match(query.sql, /p.status='failed'/);
    assert.ok(!query.sql.includes('p.*'));
    assert.ok(!query.sql.includes('FROM accounts'));
  }
  assert.match(queries[1].sql, /ORDER BY p.created_at ASC,p.id ASC LIMIT 25 OFFSET \$8/);
  assert.deepEqual(queries[1].args.slice(6), ['needs_attention', 100]);
});
test('fulfillment filters reject invalid inputs before querying', async () => {
  const manager = {
    query: () => {
      throw new Error('unexpected SQL');
    },
  } as any;
  const invalid: Record<string, string>[] = [
    { group: 'all' },
    { status: 'arbitrary' },
    { applicationId: 'other' },
    { offset: '-1' },
    { offset: '1.5' },
    { offset: 'Infinity' },
    { offset: '10000001' },
    { search: 'x'.repeat(201) },
    { scope: 'arbitrary' },
  ];
  for (const query of invalid)
    await assert.rejects(
      fulfillmentQueue(manager, 'tenant', 'actor', query),
      /Invalid fulfillment|Scope must/,
    );
  assert.deepEqual(fulfillmentPage(), { search: '', offset: 0, limit: 25 });
  assert.throws(() => fulfillmentPage(['search']), /Invalid fulfillment/);
  assert.throws(() => fulfillmentPage('', [25]), /Invalid fulfillment/);
});
test('direct detail and entitlement reads enforce visibility even for empty results', async () => {
  const calls: any[] = [];
  const manager = {
    query: async (...args: any[]) => {
      calls.push(args);
      return [];
    },
  } as any;
  await assert.rejects(
    fulfillmentDetail(manager, 'tenant', 'actor', 'operation', 'mine'),
    /not found/,
  );
  await assert.rejects(
    fulfillmentEntitlements(manager, 'tenant', 'actor', 'operation', {}),
    /not found/,
  );
  assert.equal(calls.length, 2, 'no entitlement query may run before authorization');
  assert.deepEqual(calls[0][1], ['tenant', 'actor', true, 'operation']);
  assert.match(calls[0][0], /p.id=\$4/);
  assert.match(calls[0][0], /me.status='active'/);
  assert.match(calls[0][0], /ci.tenant_id=p.tenant_id/);
});
test('application choices are scoped and paginated; entitlement requirements preserve false and pending states', async () => {
  const queries: any[] = [];
  const manager = {
    query: async (sql: string, args: unknown[]) => {
      queries.push({ sql, args });
      if (sql.startsWith('SELECT count')) return [{ total: 26 }];
      if (sql.includes('p.error')) return [{ id: 'operation' }];
      return [
        { id: 'retained', present: true },
        { id: 'removed', present: false },
        { id: 'pending', present: null },
      ];
    },
  } as any;
  const apps = await fulfillmentApplications(manager, 'tenant', 'actor', {
    scope: 'mine',
    offset: '25',
  });
  assert.equal(apps.total, 26);
  assert.match(queries[0].sql, /count\(DISTINCT a.id\)/);
  assert.equal(queries[1].args[2], true);
  assert.match(queries[1].sql, /LIMIT 25 OFFSET \$5/);
  const entitlements = await fulfillmentEntitlements(manager, 'tenant', 'actor', 'operation', {
    offset: '25',
  });
  assert.deepEqual(
    entitlements.items.map((item: any) => item.present),
    [true, false, null],
  );
  assert.match(queries.at(-1).sql, /e->>'present'/);
  assert.deepEqual(queries.at(-1).args, ['tenant', 'operation', '%%', 25]);
});
test('account candidates require the operation identity, application and account type and page on the server', async () => {
  const queries: any[] = [];
  const controller = new FulfillmentController({
    run: async (_tenant: string, _actor: string, work: Function) =>
      work({
        query: async (sql: string, args: unknown[]) => {
          queries.push({ sql, args });
          if (sql.includes('p.error'))
            return [{ application_id: app, identity_id: 'identity', account_type: 'admin' }];
          return sql.startsWith('SELECT count')
            ? [{ total: 26 }]
            : [{ id: 'account', username: 'name' }];
        },
      }),
  } as any);
  const result = await controller.accounts('tenant', { userId: 'actor' } as any, 'operation', {
    search: 'admin',
    offset: '25',
  });
  assert.equal(result.total, 26);
  assert.deepEqual(queries.at(-1).args, ['tenant', app, 'identity', 'admin', '%admin%', 25]);
  assert.match(queries.at(-1).sql, /identity_id=\$3/);
  assert.match(queries.at(-1).sql, /account_type=\$4/);
  assert.match(queries.at(-1).sql, /LIMIT 25 OFFSET \$6/);
});
