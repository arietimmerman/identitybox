import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { DataSource } from 'typeorm';
import {
  AggregationTasks,
  aggregationCapability,
} from '../../src/modules/tasks/aggregation-tasks.service';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import { Tasks } from '../../src/modules/tasks/tasks.service';
import { AuthService } from '../../src/modules/authentication/auth.service';
import { createTenant } from '../../src/modules/tenants/tenant-create';
import { domainFetch } from '../support/api-test-client';

test('aggregation eligibility uses connector capability rather than connector-name allowlists', () => {
  const base = { status: 'active' as const };
  assert.equal(
    aggregationCapability({ ...base, connectorType: 'platform', connectorConfig: {} }),
    true,
  );
  assert.equal(
    aggregationCapability({
      ...base,
      connectorType: 'csv',
      connectorConfig: { delimiter: ',', idColumn: 'id', usernameColumn: 'name' },
    }),
    true,
  );
  assert.equal(
    aggregationCapability({
      ...base,
      connectorType: 'scim',
      connectorConfig: {
        baseUrl: 'https://example.test',
        auth: 'bearer',
        usersPath: 'Users',
        groupsPath: 'Groups',
        pageSize: 100,
        aggregateGroups: true,
        operations: {},
      },
    }),
    true,
  );
  assert.equal(aggregationCapability({ ...base, connectorType: null, connectorConfig: {} }), false);
});

test(
  'platform provisioning repairs drift and Tasks durably executes, monitors and retries aggregations',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.API_ERROR_LOG_FILE = `/tmp/identitybox-operations-test-${process.pid}.log`;
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createApp } = await import('../../src/main');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const tenant = await createTenant(
      admin,
      `Operations ${randomUUID()}`,
      `${randomUUID()}@example.test`,
    );
    const other = await createTenant(
      admin,
      `Other ${randomUUID()}`,
      `${randomUUID()}@example.test`,
    );
    const [owner] = await admin.query('SELECT * FROM users WHERE tenant_id=$1', [tenant.id]);
    const [application] = await admin.query(
      "SELECT id FROM applications WHERE tenant_id=$1 AND connector_type='platform'",
      [tenant.id],
    );
    const [permission] = await admin.query(
      "SELECT id FROM authorizations WHERE tenant_id=$1 AND external_id='platform.login'",
      [tenant.id],
    );
    const [person] = await admin.query(
      "INSERT INTO identities(tenant_id,display_name,email) VALUES($1,'New login',$2) RETURNING id",
      [tenant.id, `${randomUUID()}@example.test`],
    );
    const [role] = await admin.query(
      "INSERT INTO roles(tenant_id,name) VALUES($1,'Self service') RETURNING id",
      [tenant.id],
    );
    await admin.query(
      'INSERT INTO role_authorizations(tenant_id,role_id,authorization_id) VALUES($1,$2,$3)',
      [tenant.id, role.id, permission.id],
    );
    await admin.query(
      "INSERT INTO role_assignments(tenant_id,identity_id,role_id,source) VALUES($1,$2,$3,'assignment-rule')",
      [tenant.id, person.id, role.id],
    );
    const app = await createApp();
    try {
      const provisioning = app.get(Provisioning),
        queue = app.get(AggregationTasks),
        tasks = app.get(Tasks);
      const first = await provisioning.queue(tenant.id, owner.id, person.id, application.id);
      await provisioning.processTenant(tenant.id);
      const [operation] = await admin.query(
        'SELECT status,fulfillment,verified_at FROM provisioning_operations WHERE id=$1',
        [first!.id],
      );
      assert.equal(operation.status, 'succeeded');
      assert.equal(operation.fulfillment, 'verified');
      assert.ok(operation.verified_at);
      const [user] = await admin.query(
        'SELECT id FROM users WHERE tenant_id=$1 AND identity_id=$2',
        [tenant.id, person.id],
      );
      const observation = () =>
        admin.query(
          'SELECT aa.* FROM account_authorizations aa JOIN accounts ac ON ac.id=aa.account_id AND ac.tenant_id=aa.tenant_id WHERE ac.tenant_id=$1 AND ac.identity_id=$2',
          [tenant.id, person.id],
        );
      assert.equal(
        (await observation()).length,
        1,
        'live target reads populate evidence without a full aggregation',
      );
      await admin.query(
        'DELETE FROM platform_memberships WHERE tenant_id=$1 AND user_id=$2 AND permission_id=$3',
        [tenant.id, user.id, permission.id],
      );
      await provisioning.queue(tenant.id, owner.id, person.id, application.id);
      await provisioning.processTenant(tenant.id);
      const [restored] = await admin.query('SELECT platform_user_enabled($1,$2) AS enabled', [
        tenant.id,
        user.id,
      ]);
      assert.equal(
        restored.enabled,
        true,
        'journal entry does not hide out-of-band target removal',
      );
      assert.equal((await observation()).length, 1, 'reconciliation is idempotent');
      const listed = await tasks.list(tenant.id, owner.id);
      assert.equal(listed.applications.find((a) => a.id === application.id)?.canAggregate, true);
      const schedule = await tasks.save(tenant.id, owner.id, {
        kind: 'aggregation',
        applicationId: application.id,
        enabled: true,
        intervalMinutes: 60,
      });
      const queued = await tasks.runSchedule(tenant.id, owner.id, schedule.id);
      assert.equal(queued.status, 'queued');
      assert.equal(
        (await queue.queue(tenant.id, owner.id, application.id)).id,
        queued.id,
        'duplicate run clicks share one pending task',
      );
      await assert.rejects(queue.retry(tenant.id, owner.id, queued.id), /Only failed/);
      await assert.rejects(queue.queue(other.id, owner.id, application.id), /not found/);
      await assert.rejects(queue.retry(other.id, owner.id, queued.id), /not found/);
      await Promise.all([queue.processTenant(tenant.id), queue.processTenant(tenant.id)]);
      const monitored = await tasks.list(tenant.id, owner.id);
      assert.equal(monitored.aggregationTasks[0].status, 'succeeded');
      assert.ok(monitored.aggregationTasks[0].run_id);
      assert.equal(monitored.aggregationTasks[0].attempts, 1);
      const [csv] = await admin.query(
        "INSERT INTO applications(tenant_id,name,connector_type,connector_config) VALUES($1,'CSV','csv',$2) RETURNING id",
        [tenant.id, JSON.stringify({ delimiter: ',', idColumn: 'id', usernameColumn: 'name' })],
      );
      await assert.rejects(queue.queue(tenant.id, owner.id, csv.id), /Upload/);
      await assert.rejects(
        tasks.save(tenant.id, owner.id, {
          kind: 'aggregation',
          applicationId: csv.id,
          enabled: true,
          intervalMinutes: 60,
        }),
        /uploaded file/,
      );
      const failed = await queue.queue(tenant.id, owner.id, csv.id, 'wrong,header\nvalue,name');
      await queue.processTenant(tenant.id);
      const [failure] = await admin.query(
        'SELECT status,attempts,csv,run_id FROM aggregation_tasks WHERE id=$1',
        [failed.id],
      );
      assert.equal(failure.status, 'failed');
      assert.equal(failure.attempts, 1);
      assert.ok(failure.csv);
      assert.ok(failure.run_id);
      assert.equal((await queue.retry(tenant.id, owner.id, failed.id)).status, 'queued');
      await queue.processTenant(tenant.id);
      const good = await queue.queue(tenant.id, owner.id, csv.id, 'id,name\n1,Example');
      await queue.processTenant(tenant.id);
      const [success] = await admin.query(
        'SELECT status,csv,run_id FROM aggregation_tasks WHERE id=$1',
        [good.id],
      );
      assert.equal(success.status, 'succeeded');
      assert.equal(success.csv, null);
      assert.ok(success.run_id);
      const [superseded] = await admin.query(
        'SELECT status,csv FROM aggregation_tasks WHERE id=$1',
        [failed.id],
      );
      assert.equal(superseded.status, 'superseded');
      assert.equal(superseded.csv, null);
      const [audit] = await admin.query(
        "SELECT count(*)::int AS count FROM audit_events WHERE entity_type='aggregation_tasks' AND (before_data ? 'csv' OR after_data ? 'csv')",
      );
      assert.equal(audit.count, 0, 'CSV payload is never copied into audit events');
      // A crashed worker can recover a completed run without replaying it.
      await admin.query(
        "UPDATE aggregation_tasks SET status='running',lease_until=now()-interval '1 second' WHERE id=$1",
        [good.id],
      );
      await queue.processTenant(tenant.id);
      assert.equal(
        (await admin.query('SELECT status FROM aggregation_tasks WHERE id=$1', [good.id]))[0]
          .status,
        'succeeded',
      );
      const interrupted = await queue.queue(tenant.id, owner.id, application.id);
      const [staleRun] = await admin.query(
        `INSERT INTO aggregation_runs(tenant_id,application_id,application_version,created_at)
        SELECT tenant_id,id,version,now()-interval '16 minutes' FROM applications WHERE id=$1 RETURNING id`,
        [application.id],
      );
      await admin.query(
        "UPDATE aggregation_tasks SET status='running',attempts=1,run_id=$2,lease_until=now()-interval '1 second' WHERE id=$1",
        [interrupted.id, staleRun.id],
      );
      await queue.processTenant(tenant.id);
      const [recovered] = await admin.query(
        'SELECT status,attempts,run_id FROM aggregation_tasks WHERE id=$1',
        [interrupted.id],
      );
      assert.equal(recovered.status, 'succeeded');
      assert.equal(recovered.attempts, 2);
      assert.notEqual(recovered.run_id, staleRun.id);
      assert.equal(
        (await admin.query('SELECT status FROM aggregation_runs WHERE id=$1', [staleRun.id]))[0]
          .status,
        'failed',
      );
      // Exercise the same SCIM operation routing used by the Tasks page.
      const token = await admin.transaction((m) =>
        app.get(AuthService).issue(m, tenant.id, owner.id, 'session'),
      );
      await app.listen(0, '127.0.0.1');
      const result = await domainFetch(
        `${await app.getUrl()}/api/tasks/aggregations/${application.id}/run`,
        {
          method: 'POST',
          headers: { 'X-Tenant-Id': tenant.id, Authorization: `Bearer ${token}` },
          body: '{}',
        },
      );
      assert.equal(result.status, 201);
      assert.equal(((await result.json()) as any).status, 'queued');
    } finally {
      await app.close();
      await admin.destroy();
    }
  },
);

test('aggregation drain bounds concurrency while other tenants advance past a slow tenant', async (t) => {
  const source = new DataSource({ type: 'postgres' });
  t.mock.method(source, 'query', async () =>
    ['slow', 'fast', 'next'].map((tenant_id) => ({ tenant_id })),
  );
  const queue = new AggregationTasks(undefined!, undefined!, source);
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const completed: string[] = [];
  let active = 0,
    peak = 0;
  t.mock.method(queue, 'processTenant', async (tenant: string) => {
    active++;
    peak = Math.max(peak, active);
    if (tenant === 'slow') await barrier;
    completed.push(tenant);
    active--;
    if (tenant === 'next') release();
  });
  await queue.drain();
  assert.equal(peak, 2);
  assert.deepEqual(completed, ['fast', 'next', 'slow']);
});
