import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { Applications } from '../../src/modules/applications/applications.service';
import * as registry from '../../src/modules/applications/connectors/connectors.registry';
import { Application } from '../../src/modules/applications/application.entity';
import { emptyInventory } from '../../src/modules/applications/connectors/inventory-batches';
import { publishInventory } from '../../src/modules/applications/inventory-persistence';
import { InventoryStage } from '../../src/modules/applications/inventory-stage';
import { lockGovernance } from '../../src/platform/database/governance-lock';
import { TenantContext } from '../../src/platform/database/tenant-context';

const skip = !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL;
test(
  'staging validates the complete generation and publishes atomically with bounded reads',
  { skip },
  async (t) => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize();
    const db = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations();
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        randomUUID(),
      ]);
      const context = new TenantContext(db);
      const run = <T>(work: Parameters<TenantContext['run']>[2]) =>
        context.run(tenant.id, undefined, work, 'test:staging') as Promise<T>;
      const app = await run<Application>((m) =>
        m.save(
          Application,
          m.create(Application, {
            tenantId: tenant.id,
            name: 'Staged',
            connectorType: 'csv',
            missingAccountAction: 'disable',
          }),
        ),
      );
      async function generation() {
        const [row] = await run<{ id: string }[]>((m) =>
          m.query(
            'INSERT INTO aggregation_runs(tenant_id,application_id,application_version) VALUES($1,$2,$3) RETURNING id',
            [tenant.id, app.id, app.version],
          ),
        );
        return new InventoryStage(tenant.id, row.id, run);
      }
      const stage = await generation();
      for (let page = 0; page < 3; page++)
        await stage.write({
          ...emptyInventory(),
          accounts: Array.from({ length: 1000 }, (_, i) => ({
            externalId: String(page * 1000 + i),
            username: `User ${page * 1000 + i}`,
            status: 'active' as const,
            attributes: {},
          })),
        });
      await stage.write({
        ...emptyInventory(),
        authorizations: [{ externalId: 'group', name: 'Group', kind: 'group', attributes: {} }],
      });
      await stage.write({
        ...emptyInventory(),
        memberships: [{ account: '2999', authorization: 'group' }],
      });
      const [progress] = await run<
        { account_count: number; authorization_count: number; membership_count: number }[]
      >((m) =>
        m.query(
          'SELECT account_count,authorization_count,membership_count FROM aggregation_runs WHERE tenant_id=$1 AND id=$2',
          [tenant.id, stage.runId],
        ),
      );
      assert.deepEqual(progress, {
        account_count: 3000,
        authorization_count: 1,
        membership_count: 1,
      });
      let count = 0;
      for await (const batch of stage.accounts()) {
        assert.ok(batch.length <= 1000);
        count += batch.length;
      }
      assert.equal(count, 3000);
      await assert.rejects(
        stage.write({
          ...emptyInventory(),
          accounts: [{ externalId: '0', username: 'Duplicate', status: 'active', attributes: {} }],
        }),
        /duplicate key/,
      );
      assert.equal(
        (
          await run<unknown[]>((m) =>
            m.query('SELECT id FROM accounts WHERE tenant_id=$1', [tenant.id]),
          )
        ).length,
        0,
      );
      await run(async (m) => {
        await lockGovernance(m, tenant.id);
        assert.equal(await publishInventory(m, tenant.id, app.id, app, stage.runId), 1);
        await m.query(
          "UPDATE aggregation_runs SET status='succeeded',finished_at=now() WHERE id=$1",
          [stage.runId],
        );
      });
      await assert.rejects(
        stage.write({
          ...emptyInventory(),
          accounts: [
            { externalId: 'too-late', username: 'Late', status: 'active', attributes: {} },
          ],
        }),
        /no longer active/,
      );
      const failed = await generation();
      await failed.write({
        ...emptyInventory(),
        memberships: [{ account: 'missing', authorization: 'unknown' }],
      });
      await assert.rejects(
        run((m) => publishInventory(m, tenant.id, app.id, app, failed.runId)),
        /unknown account or group/,
      );
      const [counts] = await run<{ accounts: number; memberships: number }[]>((m) =>
        m.query(
          "SELECT (SELECT count(*)::int FROM accounts WHERE tenant_id=$1 AND status='active') AS accounts,(SELECT count(*)::int FROM account_authorizations WHERE tenant_id=$1) AS memberships",
          [tenant.id],
        ),
      );
      assert.deepEqual(counts, { accounts: 3000, memberships: 1 });
      await run((m) =>
        m.query("UPDATE aggregation_runs SET status='failed',finished_at=now() WHERE id=$1", [
          failed.runId,
        ]),
      );
      const retry = await generation();
      await retry.write({
        ...emptyInventory(),
        accounts: [{ externalId: '0', username: 'User zero', status: 'active', attributes: {} }],
      });
      await assert.rejects(
        run(async (m) => {
          await publishInventory(m, tenant.id, app.id, app, retry.runId);
          throw new Error('interrupted publication');
        }),
        /interrupted publication/,
      );
      assert.equal(
        (
          await run<{ count: number }[]>((m) =>
            m.query(
              "SELECT count(*)::int AS count FROM accounts WHERE tenant_id=$1 AND status='active'",
              [tenant.id],
            ),
          )
        )[0].count,
        3000,
      );
      await run((m) => publishInventory(m, tenant.id, app.id, app, retry.runId));
      assert.equal(
        (
          await run<{ count: number }[]>((m) =>
            m.query(
              "SELECT count(*)::int AS count FROM accounts WHERE tenant_id=$1 AND status='active'",
              [tenant.id],
            ),
          )
        )[0].count,
        1,
      );
      await run((m) =>
        m.query("UPDATE aggregation_runs SET status='succeeded',finished_at=now() WHERE id=$1", [
          retry.runId,
        ]),
      );
      // Exercise the orchestration boundary: neither partial downloads nor stale
      // configurations may reach publication and disable the existing account.
      const service = new Applications(context, undefined!, undefined!, undefined!, undefined!);
      const source = registry.createConnector(
        'csv',
        { delimiter: ',', idColumn: 'id', usernameColumn: 'name' },
        { tenant: tenant.id, actor: 'test:staging', secret: '' },
      );
      for (const failure of ['download', 'configuration'] as const) {
        const connector = t.mock.method(registry, 'createConnector', () =>
          Object.assign(source, {
            async *aggregate() {
              yield {
                ...emptyInventory(),
                accounts: [
                  {
                    externalId: 'replacement',
                    username: 'New',
                    status: 'active' as const,
                    attributes: {},
                  },
                ],
              };
              if (failure === 'download') throw new Error('Interrupted download');
              await run((m) =>
                m.query('UPDATE applications SET description=$2 WHERE tenant_id=$1 AND id=$3', [
                  tenant.id,
                  'Changed during download',
                  app.id,
                ]),
              );
            },
          }),
        );
        await assert.rejects(
          service.aggregate(tenant.id, 'test:staging', app.id, 'source'),
          failure === 'download' ? /Interrupted download/ : /Configuration changed/,
        );
        connector.mock.restore();
        const [inventory] = await run<{ active: number; replacement: number }[]>((m) =>
          m.query(
            "SELECT count(*) FILTER(WHERE status='active')::int AS active,count(*) FILTER(WHERE external_id='replacement')::int AS replacement FROM accounts WHERE tenant_id=$1 AND application_id=$2",
            [tenant.id, app.id],
          ),
        );
        assert.deepEqual(inventory, { active: 1, replacement: 0 });
      }
      const [identity] = await run<{ id: string }[]>((m) =>
        m.query(
          "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Former owner') RETURNING id",
          [tenant.id],
        ),
      );
      const [account] = await run<{ id: string }[]>((m) =>
        m.query(
          "WITH updated AS (UPDATE accounts SET identity_id=$2 WHERE tenant_id=$1 AND application_id=$3 AND external_id='0' RETURNING id) SELECT id FROM updated",
          [tenant.id, identity.id, app.id],
        ),
      );
      const [operation] = await run<{ id: string }[]>((m) =>
        m.query(
          `INSERT INTO provisioning_operations(tenant_id,application_id,identity_id,account_id,action,status,origin)
        VALUES($1,$2,$3,$4,'update','succeeded',$5::jsonb) RETURNING id`,
          [
            tenant.id,
            app.id,
            identity.id,
            account.id,
            JSON.stringify({
              type: 'manual',
              sourceId: account.id,
              reason: 'Historical operation',
            }),
          ],
        ),
      );
      await run((m) =>
        m.query(
          `INSERT INTO account_authorizations(tenant_id,application_id,account_id,authorization_id,source)
        SELECT $1,$2,$3,id,'csv' FROM authorizations WHERE tenant_id=$1 AND application_id=$2 LIMIT 1`,
          [tenant.id, app.id, account.id],
        ),
      );
      const empty = await generation();
      app.missingAccountAction = 'keep';
      await run((m) => publishInventory(m, tenant.id, app.id, app, empty.runId));
      app.missingAccountAction = 'delete';
      app.missingAccountThresholdPercent = 99;
      await assert.rejects(
        run((m) => publishInventory(m, tenant.id, app.id, app, empty.runId)),
        /3000 of 3000 accounts.*99%/,
      );
      app.missingAccountThresholdPercent = 100;
      await run((m) => publishInventory(m, tenant.id, app.id, app, empty.runId));
      const [remaining] = await run<{ count: number }[]>((m) =>
        m.query(
          'SELECT count(*)::int AS count FROM accounts WHERE tenant_id=$1 AND application_id=$2',
          [tenant.id, app.id],
        ),
      );
      assert.equal(remaining.count, 0);
      const [deleted] = await run<any[]>((m) =>
        m.query(
          "SELECT sequence,before_data FROM audit_events WHERE tenant_id=$1 AND entity_type='accounts' AND entity_id=$2 AND operation='DELETE'",
          [tenant.id, account.id],
        ),
      );
      assert.equal(deleted.before_data.identity_id, identity.id);
      const subjects = await run<any[]>((m) =>
        m.query(
          "SELECT 1 FROM history_subjects WHERE tenant_id=$1 AND entity_type='identities' AND entity_id=$2 AND sequence=$3",
          [tenant.id, identity.id, deleted.sequence],
        ),
      );
      assert.equal(subjects.length, 1);
      const [retained] = await run<any[]>((m) =>
        m.query(
          'SELECT account_id,status FROM provisioning_operations WHERE tenant_id=$1 AND id=$2',
          [tenant.id, operation.id],
        ),
      );
      assert.deepEqual(retained, { account_id: null, status: 'succeeded' });
      const [membershipEvidence] = await run<any[]>((m) =>
        m.query(
          `SELECT count(*)::int AS count FROM audit_events h JOIN history_subjects s ON s.tenant_id=h.tenant_id AND s.sequence=h.sequence
        WHERE h.tenant_id=$1 AND h.entity_type='account_authorizations' AND h.operation='DELETE' AND s.entity_type='identities' AND s.entity_id=$2`,
          [tenant.id, identity.id],
        ),
      );
      assert.ok(membershipEvidence.count > 0);
      await run((m) =>
        m.query("UPDATE aggregation_runs SET status='succeeded',finished_at=now() WHERE id=$1", [
          empty.runId,
        ]),
      );
      const returning = await generation();
      await returning.write({
        ...emptyInventory(),
        accounts: [{ externalId: '0', username: 'Returned', status: 'active', attributes: {} }],
      });
      await run((m) => publishInventory(m, tenant.id, app.id, app, returning.runId));
      const [returned] = await run<any[]>((m) =>
        m.query(
          "SELECT id,identity_id FROM accounts WHERE tenant_id=$1 AND application_id=$2 AND external_id='0'",
          [tenant.id, app.id],
        ),
      );
      assert.notEqual(returned.id, account.id);
      assert.equal(returned.identity_id, null);
      const defaultApp = await run<Application>((m) =>
        m.save(
          Application,
          m.create(Application, {
            tenantId: tenant.id,
            name: 'Default policy',
            connectorType: 'csv',
          }),
        ),
      );
      assert.equal(defaultApp.missingAccountAction, 'delete');
      assert.equal(defaultApp.missingAccountThresholdPercent, null);
      const platformApp = await run<Application>((m) =>
        m.save(
          Application,
          m.create(Application, {
            tenantId: tenant.id,
            name: 'Platform policy',
            connectorType: 'platform',
          }),
        ),
      );
      assert.equal(platformApp.missingAccountAction, 'keep');
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);

test(
  'governance transaction locks coordinate shared capture without blocking other tenants',
  { skip },
  async () => {
    const db = await new DataSource({
      type: 'postgres',
      url: process.env.TEST_DATABASE_URL,
    }).initialize();
    const a = db.createQueryRunner(),
      b = db.createQueryRunner();
    try {
      await a.connect();
      await b.connect();
      await a.startTransaction();
      await b.startTransaction();
      const tenant = randomUUID(),
        other = randomUUID();
      await lockGovernance(a.manager, tenant, 'shared');
      const attempt = (id: string, shared = false) =>
        b.query(
          `SELECT pg_try_advisory_xact_lock${shared ? '_shared' : ''}(hashtextextended('governance:' || $1::text,0)) AS acquired`,
          [id],
        );
      assert.equal((await attempt(tenant))[0].acquired, false);
      assert.equal((await attempt(tenant, true))[0].acquired, true);
      assert.equal((await attempt(other))[0].acquired, true);
      await a.commitTransaction();
      assert.equal((await attempt(tenant))[0].acquired, true);
      await b.commitTransaction();
    } finally {
      if (a.isTransactionActive) await a.rollbackTransaction();
      if (b.isTransactionActive) await b.rollbackTransaction();
      await a.release();
      await b.release();
      await db.destroy();
    }
  },
);
