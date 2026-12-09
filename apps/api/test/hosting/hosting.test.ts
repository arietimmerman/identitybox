import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTenant } from '../../src/modules/tenants/tenant-create';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { routedTenant, hostingRoutes } from '../../src/modules/hosting/hosting-routing';

test('hosting routing keeps control-plane calls local and rejects conflicting tenants', () => {
  const tenant = randomUUID(),
    other = randomUUID();
  for (const path of [
    `/tenant-pages/${tenant}`,
    `/mcp/${tenant}`,
    `/auth/oauth/${tenant}/token`,
    `/.well-known/oauth-authorization-server/auth/oauth/${tenant}`,
  ]) {
    assert.equal(routedTenant(path), tenant);
    assert.throws(() => routedTenant(path, other));
  }
  assert.equal(routedTenant('/api/v1/identities', tenant), tenant);
  assert.equal(routedTenant('/auth/manager/tenants/' + tenant + '/open', tenant), undefined);
  assert.equal(routedTenant('/mcp', undefined, `Bearer ${tenant}.secret`), tenant);
  assert.throws(() => routedTenant('/api/v1/identities', 'invalid'));
});

test(
  'production split requests are admin-only, idempotent, and fence both writes and job selectors',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const db = await new DataSource(databaseOptions()).initialize();
    const tenant = await createTenant(
      admin,
      'Hosting ' + randomUUID(),
      randomUUID() + '@example.test',
      false,
    );
    const other = await createTenant(
      admin,
      'Shared ' + randomUUID(),
      randomUUID() + '@example.test',
      false,
    );
    const context = new TenantContext(db);
    await context.onModuleInit();
    const [{ id: owner }] = await admin.query('SELECT id FROM users WHERE tenant_id=$1', [
      tenant.id,
    ]);
    const key = randomUUID();
    try {
      const request = (actor: string, k = key) =>
        context.run(
          tenant.id,
          undefined,
          (m) =>
            m.query('SELECT request_tenant_deployment($1,$2,$3,$4,$5,$6) AS deployment', [
              tenant.id,
              actor,
              k,
              '2026.11.1',
              'Acme',
              tenant.name,
            ]),
          actor,
        );
      await assert.rejects(request(randomUUID()));
      const [a] = await request(owner),
        [b] = await request(owner);
      assert.equal(a.deployment.operationId, b.deployment.operationId);
      await assert.rejects(request(owner, randomUUID()));
      await assert.rejects(db.query("UPDATE tenant_deployments SET state='local'"));
      await admin.query("UPDATE tenant_deployments SET state='moving' WHERE tenant_uuid=$1", [
        tenant.id,
      ]);
      await assert.rejects(
        context.run(tenant.id, undefined, async () => true),
        /maintenance/,
      );
      await assert.rejects(
        admin.query('UPDATE tenants SET name=$2 WHERE id=$1', [tenant.id, 'Blocked']),
        /another deployment/,
      );
      // The fence also covers security-definer and privileged writes, not only API transactions.
      await assert.rejects(
        admin.query('DELETE FROM users WHERE tenant_id=$1', [tenant.id]),
        /another deployment/,
      );
      await context.run(other.id, undefined, async () => true);
      const selectors = [
        'due_access_notification_tenants',
        'due_aggregation_task_tenants',
        'due_certification_tenants',
        'due_duty_scans',
        'due_governance_metric_tenants',
        'due_provisioning_tenants',
        'due_role_assignment_tasks',
        'claim_due_scheduled_tasks',
        'claim_identity_refresh_batch',
      ];
      for (const selector of selectors) {
        const rows = await db.query(`SELECT * FROM ${selector}()`);
        assert.ok(
          rows.every((row: any) => row.tenant_id !== tenant.id),
          selector,
        );
      }
      // Hosting metadata is excluded from normal fork data/schema policy.
      await admin.query('SELECT assert_fork_schema()');
    } finally {
      await admin.query('DELETE FROM tenant_deployments WHERE tenant_uuid=$1', [tenant.id]);
      await db.destroy();
      await admin.destroy();
    }
  },
);

test(
  'release-line choices are operator-owned, idempotent and forward-only',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const db = await new DataSource(databaseOptions()).initialize();
    const t = await createTenant(
      admin,
      'Lines ' + randomUUID(),
      randomUUID() + '@example.test',
      false,
    );
    const [{ id: owner }] = await admin.query('SELECT id FROM users WHERE tenant_id=$1', [t.id]);
    const context = new TenantContext(db);
    const prefix = 'test' + randomUUID(),
      first = prefix + 'a',
      next = prefix + 'b',
      hidden = prefix + 'c';
    // Negative ordering reserves a fixture-only range, away from operator-created production lines.
    const ordinal = -Math.floor(Math.random() * 100000000) - 10;
    try {
      for (const [id, order, published] of [
        [first, ordinal, true],
        [next, ordinal + 1, false],
        [hidden, ordinal + 2, false],
      ])
        await admin.query('INSERT INTO hosting_release_lines VALUES($1,$1,$2,$3,$4)', [
          id,
          id + '.1',
          order,
          published,
        ]);
      await assert.rejects(db.query('UPDATE hosting_release_lines SET published=true'));
      const key = randomUUID();
      const request = (line: string, k = key, actor = owner) =>
        context.run(
          t.id,
          undefined,
          (m) =>
            m.query('SELECT request_release_line($1,$2,$3,$4,$5,$6) AS deployment', [
              t.id,
              actor,
              k,
              line,
              'Acme',
              t.name,
            ]),
          actor,
        );
      await assert.rejects(request(hidden));
      await assert.rejects(request('customer-invented'));
      await assert.rejects(request(first, randomUUID(), randomUUID()));
      const [a] = await request(first),
        [b] = await request(first);
      assert.equal(a.deployment.operationId, b.deployment.operationId);
      await assert.rejects(request(next));
      await admin.query(
        "UPDATE tenant_deployments SET state='local',release_line=$2,target_line=NULL WHERE tenant_uuid=$1",
        [t.id, first],
      );
      const [completedRetry] = await request(first);
      assert.equal(completedRetry.deployment.state, 'local');
      await assert.rejects(request(first, randomUUID()));
      await admin.query('UPDATE hosting_release_lines SET published=true WHERE id=$1', [next]);
      const [upgrade] = await request(next, randomUUID());
      assert.equal(upgrade.deployment.line, first);
      assert.equal(upgrade.deployment.targetLine, next);
      // A queued upgrade leaves the current line usable until the controller freezes it.
      await context.run(t.id, undefined, async () => true);
      await admin.query(
        "UPDATE tenant_deployments SET state='local',release_line=$2 WHERE tenant_uuid=$1",
        [t.id, next],
      );
      await assert.rejects(request(first, randomUUID()));
      await admin.query('SELECT assert_fork_schema()');
      await admin.query('DELETE FROM tenant_deployments WHERE tenant_uuid=$1', [t.id]);
      await assert.rejects(request(first, randomUUID()), /current release line/);
      const [newPin] = await request(next, randomUUID());
      assert.equal(newPin.deployment.targetLine, next);
    } finally {
      await admin.query('DELETE FROM tenant_deployments WHERE tenant_uuid=$1', [t.id]);
      await admin.query('DELETE FROM hosting_release_lines WHERE id=ANY($1)', [
        [first, next, hidden],
      ]);
      await db.destroy();
      await admin.destroy();
    }
  },
);
