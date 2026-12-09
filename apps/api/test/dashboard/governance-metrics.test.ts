import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GovernanceMetrics } from '../../src/modules/dashboard/governance-metrics.service';

test('collector persists one tenant-scoped sample and schedules an hourly successor', async () => {
  const calls: string[] = [];
  const collector = new GovernanceMetrics(
    {
      run: async (
        tenant: string,
        _request: unknown,
        work: (m: unknown) => unknown,
        actor: string,
      ) => {
        assert.equal(tenant, 'tenant');
        assert.equal(actor, 'system:governance-metrics');
        return work({
          query: async (sql: string, args: unknown[]) => {
            calls.push(sql);
            if (sql.includes('pg_try_advisory')) {
              assert.deepEqual(args, ['governance-metrics:tenant']);
              return [{ locked: true }];
            }
            if (sql.includes('AS waiting')) return [];
            if (sql.includes('INSERT')) assert.deepEqual(args, ['tenant']);
            return [];
          },
        });
      },
    } as any,
    { query: async () => [{ tenant_id: 'tenant' }] } as any,
  );
  await collector.drain();
  assert.equal(
    calls.filter((s) => s.includes('INSERT INTO governance_metric_snapshots')).length,
    1,
  );
  assert.ok(calls.some((s) => s.includes("interval '1 hour'")));
});
test('collector skips tenants already being collected without publishing partial snapshots', async () => {
  let calls = 0;
  const collector = new GovernanceMetrics(
    {
      run: async (_tenant: string, _request: unknown, work: (m: unknown) => unknown) =>
        work({
          query: async () => {
            calls++;
            return [{ locked: false }];
          },
        }),
    } as any,
    { query: async () => [{ tenant_id: 'tenant' }] } as any,
  );
  await collector.drain();
  assert.equal(calls, 1);
});

test('manual collection queues durable work with actor attribution and never waits for a running collector', async () => {
  const { AdministrationDashboard } = await import('../../src/modules/dashboard/dashboard.service');
  let locked = true;
  const writes: unknown[][] = [];
  const dashboard = new AdministrationDashboard({
    run: async (
      tenant: string,
      _request: unknown,
      work: (m: unknown) => unknown,
      actor: string,
    ) => {
      assert.equal(tenant, 'tenant');
      assert.equal(actor, 'reviewer');
      return work({
        query: async (sql: string, args: unknown[]) => {
          if (sql.includes('pg_try_advisory')) return [{ locked }];
          assert.ok(sql.includes('INSERT INTO governance_metric_collection'));
          writes.push(args);
          return [];
        },
      });
    },
  } as any);
  assert.deepEqual(await dashboard.queueCollection('tenant', 'reviewer'), { queued: true });
  assert.deepEqual(writes, [['tenant', 'reviewer']]);
  locked = false;
  assert.deepEqual(await dashboard.queueCollection('tenant', 'reviewer'), { queued: false });
  assert.equal(writes.length, 1);
});
