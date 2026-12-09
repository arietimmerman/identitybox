import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { governanceMetricsSql } from '../../src/modules/dashboard/governance-metrics.query';
import { AdministrationDashboard } from '../../src/modules/dashboard/dashboard.service';
import { AdministrationDashboardController } from '../../src/modules/dashboard/dashboard.operations';
import { AuthGuard } from '../../src/modules/authentication/auth.guard';
import { TenantAdminGuard } from '../../src/modules/authentication/tenant-admin.guard';
import { TenantContext } from '../../src/platform/database/tenant-context';

test('dashboard requires administrator authentication and bounds activity periods', async () => {
  assert.deepEqual(Reflect.getMetadata('__guards__', AdministrationDashboardController), [
    AuthGuard,
    TenantAdminGuard,
  ]);
  const calls: unknown[] = [];
  const service = new AdministrationDashboard({
    run: async (
      tenant: string,
      _request: unknown,
      work: (m: unknown) => unknown,
      actor: string,
    ) => {
      assert.equal(tenant, 'tenant');
      assert.equal(actor, 'actor');
      return work({
        query: async (_sql: string, args: unknown[]) => {
          if (args) calls.push(args);
          return [{ inventory: { identities: 5 } }];
        },
      });
    },
  } as any);
  const controller = new AdministrationDashboardController(service);
  const result = await controller.summary('tenant', { userId: 'actor' } as any, '30');
  assert.equal(result.days, 30);
  assert.deepEqual(calls, [['tenant', 30]]);
  for (const days of [0, 8, 365, NaN, 7.5])
    assert.throws(
      () => service.summary('tenant', 'actor', days),
      (e: any) => e.getStatus() === 400,
    );
});

test(
  'PostgreSQL dashboard counts distinct history transitions, soft/hard removals and tenant isolation',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const db = await new DataSource(databaseOptions()).initialize();
    try {
      const context = new TenantContext(db);
      const service = new AdministrationDashboard(context);
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        'Dashboard ' + randomUUID(),
      ]);
      const [foreign] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        'Other dashboard ' + randomUUID(),
      ]);
      const run = (fn: (m: any) => Promise<any>) =>
        context.run(tenant.id, undefined, fn, 'test:dashboard');
      const ids = await run(async (m) => {
        const [identity] = await m.query(
          "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Dashboard person') RETURNING id",
          [tenant.id],
        );
        const [app] = await m.query(
          "INSERT INTO applications(tenant_id,name,connector_type) VALUES($1,'Dashboard app','csv') RETURNING id",
          [tenant.id],
        );
        const [account] = await m.query(
          "INSERT INTO accounts(tenant_id,application_id,external_id,username,status) VALUES($1,$2,'dashboard','dashboard','active') RETURNING id",
          [tenant.id, app.id],
        );
        return { identity: identity.id, account: account.id, app: app.id };
      });
      await run(async (m) => {
        for (const status of ['inactive', 'active', 'inactive'])
          await m.query('UPDATE identities SET status=$2 WHERE id=$1', [ids.identity, status]);
        // An ordinary edit must not become another status transition.
        await m.query("UPDATE identities SET display_name='Renamed' WHERE id=$1", [ids.identity]);
        for (const status of ['disabled', 'active', 'deleted'])
          await m.query('UPDATE accounts SET status=$2 WHERE id=$1', [ids.account, status]);
        await m.query('DELETE FROM accounts WHERE id=$1', [ids.account]);
      });
      await context.run(foreign.id, undefined, (m) =>
        m.query("INSERT INTO identities(tenant_id,display_name) VALUES($1,'Foreign')", [
          foreign.id,
        ]),
      );
      const result = await service.summary(tenant.id, 'test:dashboard', 7);
      assert.equal(result.inventory.identities, 1);
      assert.equal(result.inventory.activeIdentities, 0);
      assert.equal(result.inventory.accounts, 0);
      assert.equal(result.current.identitiesAdded, 1);
      assert.equal(result.current.identitiesInactivated, 1);
      assert.equal(result.current.identitiesActivated, 1);
      assert.equal(result.current.accountsAdded, 1);
      assert.equal(result.current.accountsDisabled, 1);
      assert.equal(result.current.accountsActivated, 1);
      assert.equal(result.current.accountsRemoved, 1);
      assert.equal(result.previous.accountsAdded, 0);
      assert.equal(result.previous.identitiesAdded, 0);
      assert.equal(result.attention.pendingApprovals, 0);
      const metrics = await run(async (m) => {
        const [role] = await m.query(
          "INSERT INTO roles(tenant_id,name) VALUES($1,'Parent') RETURNING id",
          [tenant.id],
        );
        const [child] = await m.query(
          "INSERT INTO roles(tenant_id,name) VALUES($1,'Child') RETURNING id",
          [tenant.id],
        );
        const [expired] = await m.query(
          "INSERT INTO roles(tenant_id,name) VALUES($1,'Expired') RETURNING id",
          [tenant.id],
        );
        await m.query(
          'INSERT INTO role_inclusions(tenant_id,role_id,included_role_id) VALUES($1,$2,$3)',
          [tenant.id, role.id, child.id],
        );
        await m.query(
          "INSERT INTO role_assignments(tenant_id,identity_id,role_id,source) VALUES($1,$2,$3,'manual')",
          [tenant.id, ids.identity, role.id],
        );
        await m.query(
          "INSERT INTO role_assignments(tenant_id,identity_id,role_id,source,valid_from,valid_until) VALUES($1,$2,$3,'manual',now()-interval '2 days',now()-interval '1 day')",
          [tenant.id, ids.identity, expired.id],
        );
        const entitlements = [];
        for (let i = 0; i < 5; i++) {
          const [auth] = await m.query(
            "INSERT INTO authorizations(tenant_id,application_id,external_id,name,kind) VALUES($1,$2,$3,$3,'group') RETURNING id",
            [tenant.id, ids.app, `entitlement-${i}`],
          );
          entitlements.push(auth.id);
        }
        for (const [roleId, authId, type] of [
          [role.id, entitlements[0], null],
          [child.id, entitlements[0], null],
          [expired.id, entitlements[2], null],
          [role.id, entitlements[3], 'admin'],
          [role.id, entitlements[4], null],
        ]) {
          await m.query(
            'INSERT INTO role_authorizations(tenant_id,role_id,authorization_id,account_type) VALUES($1,$2,$3,$4)',
            [tenant.id, roleId, authId, type],
          );
        }
        for (const authId of entitlements.slice(0, 2))
          await m.query(
            "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source) VALUES($1,$2,$3,'manual')",
            [tenant.id, ids.identity, authId],
          );
        const accountIds: string[] = [];
        for (let i = 0; i < 3; i++) {
          const [account] = await m.query(
            'INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,status) VALUES($1,$2,$3,$4,$4,$5) RETURNING id',
            [
              tenant.id,
              ids.app,
              i === 1 ? null : ids.identity,
              `coverage-${i}`,
              i === 2 ? 'disabled' : 'active',
            ],
          );
          accountIds.push(account.id);
        }
        for (const [accountId, authId, source] of [
          ...entitlements.slice(0, 4).map((id) => [accountIds[0], id, 'one']),
          [accountIds[0], entitlements[0], 'two'],
          [accountIds[1], entitlements[0], 'one'],
          [accountIds[2], entitlements[0], 'one'],
        ])
          await m.query(
            'INSERT INTO account_authorizations(tenant_id,application_id,account_id,authorization_id,source) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,account_id,authorization_id) DO NOTHING',
            [tenant.id, ids.app, accountId, authId, source],
          );
        const [counts] = await m.query(governanceMetricsSql, [tenant.id]);
        return counts;
      });
      assert.deepEqual(metrics, {
        uncorrelatedAccounts: 1,
        totalAccounts: 3,
        observedMemberships: 5,
        roleExplained: 1,
        directOnly: 1,
        unexplained: 2,
        uncorrelatedMemberships: 1,
        desiredTargets: 4,
        desiredObserved: 2,
        roleDesired: 3,
        roleDesiredNotObserved: 2,
      });
      await run((m) =>
        m.query(
          `INSERT INTO governance_metric_snapshots(tenant_id,captured_at,metrics)
        VALUES($1,now()-interval '7 days',$2::jsonb),($1,now()-interval '1 minute',$3::jsonb)`,
          [
            tenant.id,
            JSON.stringify({ ...metrics, uncorrelatedAccounts: 3 }),
            JSON.stringify(metrics),
          ],
        ),
      );
      const progress = await service.summary(tenant.id, 'test:dashboard', 7);
      assert.equal(progress.governance.latest.metrics.uncorrelatedAccounts, 1);
      assert.equal(progress.governance.baseline.metrics.uncorrelatedAccounts, 3);
      assert.equal(
        (await service.summary(foreign.id, 'test:dashboard', 7)).governance.latest,
        null,
      );

      assert.equal(
        (await service.summary(foreign.id, 'test:dashboard', 30)).current.identitiesAdded,
        1,
      );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
