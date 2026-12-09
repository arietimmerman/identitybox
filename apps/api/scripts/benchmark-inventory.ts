import assert from 'node:assert/strict';
/** Explicit opt-in disposable database workload. Requires explicit administrative and restricted database URLs. */
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { Application } from '../src/modules/applications/application.entity';
import { publishInventory } from '../src/modules/applications/inventory-persistence';
import { InventoryStage } from '../src/modules/applications/inventory-stage';
import { lockGovernance } from '../src/platform/database/governance-lock';
import { TenantContext } from '../src/platform/database/tenant-context';
async function main() {
  if (!process.env.BENCHMARK_ADMIN_DATABASE_URL || !process.env.BENCHMARK_DATABASE_URL)
    throw new Error(
      'Set explicit disposable BENCHMARK_ADMIN_DATABASE_URL and BENCHMARK_DATABASE_URL',
    );
  process.env.ADMIN_DATABASE_URL = process.env.BENCHMARK_ADMIN_DATABASE_URL;
  process.env.DATABASE_URL = process.env.BENCHMARK_DATABASE_URL;
  const { adminSource, databaseOptions } = await import('../src/platform/database/data-source');
  const admin = await adminSource().initialize(),
    db = await new DataSource(databaseOptions()).initialize();
  let peak = process.memoryUsage().rss;
  const samples: { records: number; rss: number; heap: number }[] = [];
  const interval = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 100);
  const started = performance.now();
  try {
    await admin.runMigrations();
    const [tenant] = process.env.BENCHMARK_TENANT_ID
      ? await admin.query(
          "SELECT id FROM tenants WHERE id=$1 AND name LIKE 'Inventory benchmark %'",
          [process.env.BENCHMARK_TENANT_ID],
        )
      : await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
          `Inventory benchmark ${randomUUID()}`,
        ]);
    if (!tenant)
      throw new Error('The reusable tenant must be a synthetic inventory benchmark tenant');
    const context = new TenantContext(db);
    const run = <T>(work: Parameters<TenantContext['run']>[2]) =>
      context.run(tenant.id, undefined, work, 'benchmark:inventory') as Promise<T>;
    console.log('Ensuring 100000 identities');
    if (!process.env.BENCHMARK_TENANT_ID)
      await run((m) =>
        m.query(
          "INSERT INTO identities(tenant_id,display_name,source,external_id) SELECT $1,'Person '||n,'benchmark',n::text FROM generate_series(1,100000) n",
          [tenant.id],
        ),
      );
    const app = await run<Application>(
      async (m) =>
        (await m.findOneBy(Application, { tenantId: tenant.id, name: 'Synthetic inventory' })) ??
        m.save(
          Application,
          m.create(Application, {
            tenantId: tenant.id,
            name: 'Synthetic inventory',
            connectorType: 'csv',
            missingAccountAction: 'disable',
          }),
        ),
    );
    const [generation] = await run<{ id: string }[]>((m) =>
      m.query(
        'INSERT INTO aggregation_runs(tenant_id,application_id,application_version) VALUES($1,$2,$3) RETURNING id',
        [tenant.id, app.id, app.version],
      ),
    );
    const stage = new InventoryStage(tenant.id, generation.id, run);
    const stagingStart = performance.now();
    for (let offset = 0; offset < 1000000; offset += 1000) {
      await stage.write({
        accounts:
          offset < 100000
            ? Array.from({ length: 1000 }, (_, i) => ({
                externalId: String(offset + i),
                username: `Person ${offset + i}`,
                status: 'active' as const,
                attributes: { department: 'Operations' },
              }))
            : [],
        authorizations: Array.from({ length: 1000 }, (_, i) => ({
          externalId: String(offset + i),
          name: `Entitlement ${offset + i}`,
          kind: 'group',
          attributes: {},
        })),
        memberships: Array.from({ length: 1000 }, (_, i) => ({
          account: String((offset + i) % 100000),
          authorization: String(offset + i),
        })),
      });
      if (offset % 100000 === 0) {
        const memory = process.memoryUsage();
        samples.push({ records: offset + 1000, rss: memory.rss, heap: memory.heapUsed });
        console.log(`Staged ${offset + 1000} entitlements`);
      }
    }
    const stagingMs = performance.now() - stagingStart;
    const plan = await run((m) =>
      m.query(
        "EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT sequence,payload FROM aggregation_stage WHERE tenant_id=$1 AND run_id=$2 AND kind='accounts' AND sequence>0 ORDER BY sequence LIMIT 1000",
        [tenant.id, stage.runId],
      ),
    );
    console.log('Publishing complete inventory');
    const publicationStart = performance.now();
    await run(async (m) => {
      await lockGovernance(m, tenant.id);
      await m.query("SET LOCAL statement_timeout='30min'");
      await publishInventory(m, tenant.id, app.id, app, stage.runId);
      await m.query(
        "UPDATE aggregation_runs SET status='succeeded',account_count=100000,authorization_count=1000000,membership_count=1000000,finished_at=now() WHERE id=$1",
        [stage.runId],
      );
    });
    const publicationMs = performance.now() - publicationStart;
    let accounts = 0;
    for await (const batch of stage.accounts()) accounts += batch.length;
    const [publishedCounts] = await run<
      { identities: number; accounts: number; entitlements: number; memberships: number }[]
    >((m) =>
      m.query(
        `SELECT (SELECT count(*)::int FROM identities WHERE tenant_id=$1) AS identities,
        (SELECT count(*)::int FROM accounts WHERE tenant_id=$1 AND application_id=$2) AS accounts,
        (SELECT count(*)::int FROM authorizations WHERE tenant_id=$1 AND application_id=$2) AS entitlements,
        (SELECT count(*)::int FROM account_authorizations WHERE tenant_id=$1 AND application_id=$2) AS memberships`,
        [tenant.id, app.id],
      ),
    );
    assert.deepEqual(publishedCounts, {
      identities: 100000,
      accounts: 100000,
      entitlements: 1000000,
      memberships: 1000000,
    });
    const locks = await admin.query(
      'SELECT wait_event_type,wait_event,count(*) FROM pg_stat_activity WHERE datname=current_database() GROUP BY wait_event_type,wait_event',
    );
    const result = {
      tenantId: tenant.id,
      identities: 100000,
      accounts,
      entitlements: 1000000,
      memberships: 1000000,
      stagingMs,
      publicationMs,
      publishedCounts,
      totalMs: performance.now() - started,
      peakWorkerRssBytes: peak,
      samples,
      stagingPlan: plan,
      lockSnapshot: locks,
    };
    writeFileSync(
      process.env.BENCHMARK_RESULT ?? '/tmp/identitybox-inventory-benchmark.json',
      JSON.stringify(result, null, 2),
    );
    console.log(
      JSON.stringify({
        ...result,
        stagingPlan: undefined,
        samples: undefined,
        lockSnapshot: undefined,
      }),
    );
  } finally {
    clearInterval(interval);
    await db.destroy();
    await admin.destroy();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
