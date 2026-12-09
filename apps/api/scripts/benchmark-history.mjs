// Run only against a disposable database whose name contains "bench", after migrations.
import pg from 'pg';
import { performance } from 'node:perf_hooks';
const url = process.env.HISTORY_BENCH_DATABASE_URL;
if (!url || !new URL(url).pathname.includes('bench'))
  throw new Error('HISTORY_BENCH_DATABASE_URL must identify a disposable benchmark database');
const count = Number(process.env.HISTORY_BENCH_OBJECTS ?? 1000000);
if (!Number.isSafeInteger(count) || count < 100 || count > 10000000)
  throw new Error('Invalid HISTORY_BENCH_OBJECTS');
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const {
    rows: [tenant],
  } = await client.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
    'History benchmark ' + Date.now(),
  ]);
  console.log(JSON.stringify({ tenant: tenant.id, objects: count }));
  const start = performance.now();
  for (let offset = 0; offset < count; offset += 10000) {
    await client.query('BEGIN');
    await client.query(
      "SELECT set_config('app.actor','benchmark',true),set_config('app.tenant_id',$1,true)",
      [tenant.id],
    );
    await client.query(
      `INSERT INTO roles(tenant_id,name) SELECT $1,'Benchmark '||lpad(n::text,10,'0') FROM generate_series($2::int,$3::int) n`,
      [tenant.id, offset + 1, Math.min(offset + 10000, count)],
    );
    await client.query('COMMIT');
    if ((offset + 10000) % 100000 === 0)
      console.log(
        JSON.stringify({
          inserted: Math.min(offset + 10000, count),
          elapsedSeconds: Math.round((performance.now() - start) / 1000),
        }),
      );
  }
  await client.query(
    'ANALYZE roles; ANALYZE object_history; ANALYZE history_subjects; ANALYZE history_objects; ANALYZE history_change_sets',
  );
  const {
    rows: [object],
  } = await client.query('SELECT id FROM roles WHERE tenant_id=$1 ORDER BY id LIMIT 1', [
    tenant.id,
  ]);
  for (let i = 0; i < 100; i++)
    await client.query('UPDATE roles SET description=$3 WHERE tenant_id=$1 AND id=$2', [
      tenant.id,
      object.id,
      'Revision ' + i,
    ]);
  await client.query('BEGIN');
  await client.query('SET LOCAL ROLE identitybox_app');
  await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenant.id]);
  const cases = {
    current: [
      'SELECT id,name FROM roles WHERE tenant_id=$1 ORDER BY lower(name),id LIMIT 50',
      [tenant.id],
    ],
    objectHistory: [
      "SELECT sequence,operation,occurred_at FROM object_history WHERE tenant_id=$1 AND entity_type='roles' AND entity_id=$2 ORDER BY sequence DESC LIMIT 50",
      [tenant.id, object.id],
    ],
    relatedHistory: [
      `SELECT h.sequence,h.operation,c.actor FROM history_subjects s JOIN object_history h ON h.tenant_id=s.tenant_id AND h.sequence=s.sequence JOIN history_change_sets c ON c.tenant_id=h.tenant_id AND c.transaction_id=h.transaction_id WHERE s.tenant_id=$1 AND s.entity_type='roles' AND s.entity_id=$2 ORDER BY s.sequence DESC LIMIT 50`,
      [tenant.id, object.id],
    ],
    tenantHistory: [
      'SELECT sequence,entity_type,entity_id FROM object_history WHERE tenant_id=$1 ORDER BY sequence DESC LIMIT 50',
      [tenant.id],
    ],
  };
  const report = {
    objects: count,
    loadSeconds: Math.round((performance.now() - start) / 1000),
    queries: {},
  };
  for (const [name, [sql, args]] of Object.entries(cases)) {
    const times = [];
    for (let i = 0; i < 30; i++) {
      const t = performance.now();
      await client.query(sql, args);
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    const { rows } = await client.query('EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ' + sql, args);
    report.queries[name] = { p50Ms: times[15], p95Ms: times[28], plan: rows[0]['QUERY PLAN'] };
  }
  await client.query('ROLLBACK');
  console.log(JSON.stringify(report, null, 2));
} finally {
  await client.end();
}
