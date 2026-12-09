import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { TenantContext } from '../../src/platform/database/tenant-context';

const skip = !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL;
test(
  'batched inventory history preserves revisions, both relationship endpoints and attribution',
  { skip },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize();
    const db = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations();
      const [tenant, foreign] = await admin.query(
        'INSERT INTO tenants(name) VALUES($1),($2) RETURNING id',
        [randomUUID(), randomUUID()],
      );
      const context = new TenantContext(db);
      await context.run(
        tenant.id,
        'batch-request',
        async (m) => {
          const [app] = await m.query(
            "INSERT INTO applications(tenant_id,name,connector_type) VALUES($1,'History batch','csv') RETURNING id",
            [tenant.id],
          );
          const [first, second] = await m.query(
            "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Before'),($1,'After') RETURNING id",
            [tenant.id],
          );
          await m.query(
            "INSERT INTO accounts(tenant_id,application_id,external_id,username,identity_id) SELECT $1,$2,n::text,'Person '||n,$3 FROM generate_series(1,128)n",
            [tenant.id, app.id, first.id],
          );
          await m.query('UPDATE accounts SET identity_id=$2 WHERE tenant_id=$1', [
            tenant.id,
            second.id,
          ]);
          // A metadata-only statement must not create revisions or change the chain.
          await m.query(
            'UPDATE accounts SET last_observed_at=now(),version=version+1 WHERE tenant_id=$1',
            [tenant.id],
          );
          const [counts] = await m.query(
            "SELECT count(*)::int count,count(previous_sequence)::int linked FROM object_history WHERE tenant_id=$1 AND entity_type='accounts'",
            [tenant.id],
          );
          assert.deepEqual(counts, { count: 256, linked: 128 });
          const refs = await m.query(
            `SELECT h.entity_id,count(*)::int count FROM history_subjects h JOIN object_history e USING(tenant_id,sequence)
        WHERE h.tenant_id=$1 AND h.entity_type='identities' AND e.entity_type='accounts' GROUP BY h.entity_id`,
            [tenant.id],
          );
          assert.deepEqual(
            new Map(refs.map((r: { entity_id: string; count: number }) => [r.entity_id, r.count])),
            new Map([
              [first.id, 256],
              [second.id, 128],
            ]),
          );
          const changes = await m.query(
            `SELECT DISTINCT c.actor,c.request_id FROM object_history h JOIN history_change_sets c USING(tenant_id,transaction_id)
        WHERE h.tenant_id=$1 AND h.entity_type='accounts'`,
            [tenant.id],
          );
          assert.deepEqual(changes, [{ actor: 'test:batch-history', request_id: 'batch-request' }]);
          await m.query('DELETE FROM accounts WHERE tenant_id=$1', [tenant.id]);
          const [deleted] = await m.query(
            "SELECT count(*)::int count FROM object_history WHERE tenant_id=$1 AND entity_type='accounts' AND operation='DELETE' AND snapshot IS NULL AND previous_sequence IS NOT NULL",
            [tenant.id],
          );
          assert.equal(deleted.count, 128);
          const [objects] = await m.query(
            "SELECT count(*)::int count FROM history_objects WHERE tenant_id=$1 AND entity_type='accounts' AND deleted",
            [tenant.id],
          );
          assert.equal(objects.count, 128);
        },
        'test:batch-history',
      );
      await context.run(foreign.id, undefined, async (m) => {
        assert.equal(
          (await m.query('SELECT * FROM object_history WHERE tenant_id=$1', [tenant.id])).length,
          0,
        );
      });
      await assert.rejects(
        context.run(tenant.id, undefined, async (m) => {
          await m.query(
            "INSERT INTO accounts(tenant_id,application_id,external_id,username) SELECT tenant_id,id,'rollback','Rollback' FROM applications WHERE tenant_id=$1",
            [tenant.id],
          );
          throw new Error('rollback');
        }),
        /rollback/,
      );
      const [remaining] = await admin.query(
        "SELECT count(*)::int count FROM object_history WHERE tenant_id=$1 AND entity_type='accounts'",
        [tenant.id],
      );
      assert.equal(remaining.count, 384, 'rolled-back inserts leave no history');
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
