import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { validateAuthoritativeSource } from '../../src/modules/applications/authoritative-source.service';
import { csvSnapshot } from '../../src/modules/applications/connectors/definitions/csv/inventory';
import { AdministrationDashboard } from '../../src/modules/dashboard/dashboard.service';
import { governanceMetricsSql } from '../../src/modules/dashboard/governance-metrics.query';
import { validatePolicyConfiguration } from '../../src/modules/provisioning/provisioning.policy';
import { demoMetricSeries } from '../../src/modules/tenants/demo-dashboard';
import {
  demoAttributes,
  demoConnector,
  demoCsv,
  demoSourceMappings,
  demoTargetMappings,
  demoTargetPolicy,
} from '../../src/modules/tenants/demo-data';
import {
  createManagedTenant,
  createTenant,
  parseTenantCreateArgs,
} from '../../src/modules/tenants/tenant-create';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { TransformService } from '../../src/platform/transforms/service';
import { aggregationClient } from '../support/aggregation-fixture';
import { createApiTestClient } from '../support/api-fixture';

test('tenant CLI demo options and deterministic snapshots', () => {
  assert.equal(parseTenantCreateArgs(['Demo', 'owner@example.test', '--demo']).demo, true);
  assert.equal(parseTenantCreateArgs(['--no-demo', 'Demo', 'owner@example.test']).demo, false);
  assert.equal(parseTenantCreateArgs(['Demo', 'owner@example.test']).demo, undefined);
  for (const args of [
    ['Demo', 'bad-email'],
    ['Demo', 'owner@example.test', '--demo', '--no-demo'],
    ['Demo', 'owner@example.test', '--typo'],
  ])
    assert.throws(() => parseTenantCreateArgs(args));
  assert.equal(demoAttributes.length, 10);
  assert.deepEqual(
    [0, 1, 2].map((index) => csvSnapshot(demoCsv(index), demoConnector).accounts.length),
    [200, 136, 69],
  );
  for (const config of [
    {},
    [],
    { identityType: 'human', displayNamePath: ['__proto__'], emailPath: ['email'] },
  ])
    assert.throws(() => validateAuthoritativeSource(config));
});

test('recent hires follow the seed date across years and applications', () => {
  for (const date of ['2028-03-01', '2033-01-01']) {
    const seedDate = new Date(date);
    const snapshot = (index: number) => csvSnapshot(demoCsv(index, seedDate), demoConnector);
    const people = snapshot(0).accounts;
    assert.equal(people.at(-1)?.attributes.startDate, date);
    const hires = people.filter(
      ({ attributes }) =>
        seedDate.valueOf() - Date.parse(String(attributes.startDate)) <= 30 * 86400000,
    );
    assert.equal(hires.length, 12);
    const byId = new Map(
      people.map(({ attributes }) => [attributes.employeeId, attributes.startDate]),
    );
    for (const index of [1, 2]) {
      const accounts = snapshot(index).accounts;
      assert.equal(accounts.filter((a) => !a.attributes.employeeId).length, 3);
      for (const { attributes } of accounts.filter((a) => a.attributes.employeeId))
        assert.equal(attributes.startDate, byId.get(attributes.employeeId));
    }
  }
});

test(
  'demo tenant provides employees, actionable approvals and repeatable atomic HR imports',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createApp } = await import('../../src/main');
    const { hashToken } = await import('../../src/modules/authentication/auth.context');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const app = await createApp();
    try {
      const tenant = await createTenant(admin, `Demo ${randomUUID()}`, 'owner@example.test', true);
      assert.equal(tenant.demoData?.accounts, 405);
      const dashboard = new AdministrationDashboard(new TenantContext(admin));
      const summary = await dashboard.summary(tenant.id, 'test:dashboard', 30);
      assert.equal(summary.demoHistory, true);
      const [activity] = await admin.query(
        `SELECT count(*)::int AS recent FROM dashboard_demo_history d
         JOIN object_history h ON h.tenant_id=d.tenant_id AND h.sequence=d.sequence
         WHERE d.tenant_id=$1 AND h.operation='UPDATE'
         AND d.simulated_at BETWEEN now()-interval '12 hours' AND now()`,
        [tenant.id],
      );
      assert.ok(activity.recent > 0);
      assert.equal(summary.governance.latest.metrics.uncorrelatedAccounts, 6);
      assert.equal(summary.governance.latest.metrics.uncorrelatedMemberships, 4);
      assert.ok(summary.governance.history.length >= 30);
      assert.ok(summary.current.accountsAdded > 0);
      assert.ok(summary.previous.accountsAdded > 0);
      assert.ok(summary.current.accountsRemoved > 0);
      assert.ok(summary.current.accountsDisabled > 0);
      assert.ok(summary.current.identitiesInactivated > 0);
      assert.ok(summary.governance.latest.metrics.desiredTargets > 0);
      assert.ok(summary.governance.latest.metrics.desiredObserved > 0);
      assert.ok(
        summary.governance.latest.metrics.desiredObserved <=
          summary.governance.latest.metrics.desiredTargets,
      );
      const [realMetrics] = await new TenantContext(admin).run(tenant.id, undefined, (m) =>
        m.query(governanceMetricsSql, [tenant.id]),
      );
      assert.deepEqual(summary.governance.latest.metrics, realMetrics);
      assert.equal(summary.governance.baseline.metrics.demoScenario, true);
      assert.equal(summary.governance.latest.metrics.demoScenario, undefined);
      assert.ok(
        summary.governance.baseline.metrics.uncorrelatedAccounts > realMetrics.uncorrelatedAccounts,
      );

      assert.equal(tenant.demoData?.accessRequests, 96);
      assert.equal(tenant.demoData?.pendingApprovals, 32);
      assert.equal(tenant.demoData?.roles, 20);
      assert.equal(tenant.demoData?.automaticRoles, 12);
      assert.equal(tenant.demoData?.workgroups, 8);
      assert.equal(tenant.demoData?.accessReviews, 3);
      const groups = await admin.query(
        `SELECT w.id,count(m.id)::int AS members FROM workgroups w
         LEFT JOIN workgroup_members m ON m.tenant_id=w.tenant_id AND m.workgroup_id=w.id
         WHERE w.tenant_id=$1 GROUP BY w.id`,
        [tenant.id],
      );
      assert.equal(groups.length, 8);
      assert.ok(groups.every((g: any) => g.members === 5));
      const campaigns = await admin.query(
        `SELECT c.status,count(i.id)::int AS items,
         count(i.id) FILTER(WHERE i.decision IS NULL)::int AS pending,
         count(i.id) FILTER(WHERE i.decision='keep')::int AS kept
         FROM certification_campaigns c LEFT JOIN certification_items i
           ON i.tenant_id=c.tenant_id AND i.campaign_id=c.id
         WHERE c.tenant_id=$1 GROUP BY c.id ORDER BY c.status`,
        [tenant.id],
      );
      assert.deepEqual(
        campaigns.map((c: any) => c.status),
        ['active', 'closed', 'draft'],
      );
      assert.ok(campaigns[0].pending >= 6);
      assert.equal(campaigns[0].kept, 2);
      assert.ok(campaigns[1].kept >= 8);
      assert.equal(campaigns[1].pending, 0);
      assert.equal(campaigns[2].items, 0);
      const [reviewEvidence] = await admin.query(
        `SELECT count(*) FILTER(WHERE i.identity_id=i.reviewer_identity_id)::int AS self_reviews,
         count(*) FILTER(WHERE i.reviewer_identity_id<>u.identity_id OR i.reviewer_identity_id IS NULL)::int AS other_reviewers,
         count(*) FILTER(WHERE i.snapshot->>'assignmentVersion' IS NULL)::int AS missing_snapshot
         FROM certification_items i JOIN users u ON u.tenant_id=i.tenant_id AND platform_is_admin(u.tenant_id,u.id)
         WHERE i.tenant_id=$1`,
        [tenant.id],
      );
      assert.deepEqual(reviewEvidence, {
        self_reviews: 0,
        other_reviewers: 0,
        missing_snapshot: 0,
      });
      const [emails] = await admin.query(
        `SELECT count(*)::int AS pending FROM access_notifications
         WHERE tenant_id=$1 AND certification_item_id IS NOT NULL AND email_status='pending'`,
        [tenant.id],
      );
      assert.equal(emails.pending, 0);

      const [organization] = await admin.query(
        `SELECT count(*) FILTER (WHERE manager_id IS NOT NULL)::int AS managed,
        count(DISTINCT manager_id)::int AS managers FROM identities WHERE tenant_id=$1`,
        [tenant.id],
      );
      assert.equal(organization.managed, 199);
      assert.equal(organization.managers, 73);
      const [history] = await admin.query(
        `SELECT count(*)::int AS n FROM object_history WHERE tenant_id=$1 AND entity_type='identities' AND operation='UPDATE'`,
        [tenant.id],
      );
      assert.ok(history.n >= 295);
      const empty = await createTenant(admin, `Empty ${randomUUID()}`, 'owner@example.test', false);
      const emptyDashboard = await dashboard.summary(empty.id, 'test:dashboard', 30);
      const [emptyGovernance] = await admin.query(
        `SELECT (SELECT count(*)::int FROM workgroups WHERE tenant_id=$1) AS groups,
         (SELECT count(*)::int FROM certification_campaigns WHERE tenant_id=$1) AS campaigns`,
        [empty.id],
      );
      assert.deepEqual(emptyGovernance, { groups: 0, campaigns: 0 });
      assert.equal(emptyDashboard.demoHistory, false);
      assert.equal(emptyDashboard.governance.latest, null);

      assert.equal(
        (
          await admin.query('SELECT count(*)::int AS n FROM identities WHERE tenant_id=$1', [
            empty.id,
          ])
        )[0].n,
        1,
      );
      assert.equal(
        (
          await admin.query('SELECT count(*)::int AS n FROM access_requests WHERE tenant_id=$1', [
            empty.id,
          ])
        )[0].n,
        0,
      );
      const distribution = await admin.query(
        `SELECT n, count(*)::int AS identities FROM
      (SELECT i.id, count(a.id)::int AS n FROM identities i LEFT JOIN accounts a ON a.tenant_id=i.tenant_id AND a.identity_id=i.id AND a.application_id IN (SELECT id FROM applications WHERE tenant_id=$1 AND connector_type<>'platform')
       WHERE i.tenant_id=$1 GROUP BY i.id) counts GROUP BY n ORDER BY n`,
        [tenant.id],
      );
      assert.deepEqual(distribution, [
        { n: 0, identities: 1 },
        { n: 1, identities: 67 },
        { n: 2, identities: 67 },
        { n: 3, identities: 66 },
      ]);
      const [user] = await admin.query(
        'SELECT id FROM users WHERE tenant_id=$1 AND platform_is_admin(tenant_id,id)',
        [tenant.id],
      );
      const token = randomBytes(32).toString('base64url');
      await admin.query(
        "INSERT INTO auth_tokens(hash,tenant_id,user_id,kind,expires_at) VALUES($1,$2,$3,'session',now()+interval '1 hour')",
        [hashToken(token), tenant.id, user.id],
      );
      await app.listen(0, '127.0.0.1');
      const origin = await app.getUrl();
      const request = aggregationClient(
        app,
        admin,
        tenant.id,
        createApiTestClient(origin, tenant.id, token),
      );
      // Demo rule assignments are persisted asynchronously, just like normal roles.
      const { RoleAssignmentWorker } = await import(
        '../../src/modules/roles/role-assignment.worker'
      );
      for (let attempt = 0; attempt < 100; attempt++) {
        await app.get(RoleAssignmentWorker).drain();
        const [pending] = await admin.query(
          'SELECT count(*)::int AS n FROM role_assignment_tasks WHERE tenant_id=$1',
          [tenant.id],
        );
        if (!pending.n) break;
        if (attempt === 99) assert.fail('Demo role assignments did not finish');
      }
      const roles = await request('roles/directory');
      assert.equal(roles.status, 200);
      assert.equal(roles.body.items.length, 20);
      assert.equal(roles.body.items.filter((role: any) => role.assignmentRule).length, 12);
      for (const role of roles.body.items) {
        const detail = await request(`roles/${role.id}`);
        assert.equal(detail.status, 200);
        assert.ok(detail.body.ownerIdentityId);
        assert.equal(detail.body.authorizations.length, 1);
        if (role.assignmentRule) {
          const condition = role.assignmentRule.filter;
          const [, attribute] = JSON.parse(Buffer.from(condition.field.slice(5), 'hex').toString());
          assert.equal(detail.body.members.length, attribute === 'department' ? 25 : 50);
          for (const member of detail.body.members) {
            assert.equal(member.source, 'assignment-rule');
            assert.equal(member.identity.attributes[attribute], condition.value);
          }
        }
      }
      assert.equal((await request('access-requests/catalog')).body.items.length, 8);
      assert.equal(
        (
          await admin.query('SELECT count(*)::int AS n FROM roles WHERE tenant_id=$1', [empty.id])
        )[0].n,
        0,
      );
      const statuses = await admin.query(
        'SELECT status, count(*)::int AS n FROM access_requests WHERE tenant_id=$1 GROUP BY status ORDER BY status',
        [tenant.id],
      );
      assert.deepEqual(statuses, [
        { status: 'approved', n: 32 },
        { status: 'cancelled', n: 16 },
        { status: 'pending', n: 32 },
        { status: 'rejected', n: 16 },
      ]);
      const approvals = await request('access-requests/approvals');
      assert.equal(approvals.status, 200);
      assert.equal(approvals.body.length, 32);
      const decided = await request(`access-requests/approvals/${approvals.body[0].id}/decision`, {
        decision: 'approve',
      });
      assert.equal(decided.status, 201, JSON.stringify(decided.body));
      assert.equal(decided.body.status, 'approved');
      assert.equal((await request('access-requests/approvals')).body.length, 31);
      assert.equal(
        (
          await admin.query(
            "SELECT count(*)::int AS n FROM role_assignments WHERE tenant_id=$1 AND source='access-request'",
            [tenant.id],
          )
        )[0].n,
        33,
      );
      const directory = await request('identities');
      assert.equal(directory.status, 200);
      assert.equal(directory.body.total, 201);
      assert.equal(directory.body.items.length, 25);
      const lastPage = await request('identities?offset=176&limit=25');
      assert.equal(lastPage.body.items.length, 25);
      const detail = await request(`identities/${directory.body.items[0].id}`);
      assert.equal(detail.body.definitions.length, 10);
      assert.equal(Object.keys(detail.body.identity.attributes).length, 10);
      assert.ok(detail.body.accounts.length >= 1 && detail.body.accounts.length <= 4);
      assert.ok(detail.body.grants.length);
      assert.equal((await request('identities', undefined, 'GET', empty.id)).status, 401);
      const applications = (await request('applications')).body.items;
      assert.equal(applications.length, 4);
      const hr = applications.find((a: any) => a.authoritativeSource);
      assert.equal(hr.name, 'People HR');
      const configBody = {
        name: hr.name,
        status: hr.status,
        connectorType: hr.connectorType,
        connectorConfig: hr.connectorConfig,
        missingAccountAction: hr.missingAccountAction,
        version: hr.version,
      };
      assert.equal(
        (
          await request(
            `applications/${hr.id}`,
            {
              ...configBody,
              authoritativeSource: { ...hr.authoritativeSource, identityType: 'missing' },
            },
            'PUT',
          )
        ).status,
        400,
      );
      const saved = await request(`applications/${hr.id}`, configBody, 'PUT');
      assert.equal(saved.status, 200);
      assert.deepEqual(saved.body.authoritativeSource, hr.authoritativeSource);
      const repeated = await request(`applications/${hr.id}/aggregate`, { csv: demoCsv(0) });
      assert.equal(repeated.status, 201, JSON.stringify(repeated.body));
      assert.deepEqual(repeated.body.identities, { created: 0, updated: 200 });
      assert.equal((await request('identities')).body.total, 201);
      const lines = demoCsv(0).split('\n');
      const newRow = lines[1]
        .replaceAll('EMP00001', 'EMP01001')
        .replaceAll('employee0001', 'employee1001')
        .replace('Alex Bakker', 'New Employee');
      const created = await request(`applications/${hr.id}/aggregate`, {
        csv: lines[0] + '\n' + newRow,
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.deepEqual(created.body.identities, { created: 1, updated: 0 });
      const changed = await request(`applications/${hr.id}/aggregate`, {
        csv: lines[0] + '\n' + newRow.replace('New Employee', 'Updated Employee'),
      });
      assert.equal(changed.status, 201);
      assert.deepEqual(changed.body.identities, { created: 0, updated: 1 });
      const found = (await request('identities?search=EMP01001')).body;
      assert.equal(found.items[0].displayName, 'Updated Employee');
      assert.equal(found.items[0].attributes.fte, 0.8);
      const invalid = await request(`applications/${hr.id}/aggregate`, {
        csv:
          lines[0] +
          '\n' +
          newRow.replace('New Employee', 'Must roll back').replace('"0.8"', '"invalid"'),
      });
      assert.equal(invalid.body.taskStatus, 'failed');
      assert.equal(
        (await request('identities?search=EMP01001')).body.items[0].displayName,
        'Updated Employee',
      );
      // Required mapped values fail during commit, after account persistence, and roll back the inventory too.
      const missing = await request(`applications/${hr.id}/aggregate`, {
        csv: lines[0] + '\n' + newRow.replace(',"EMP01001",', ',"",'),
      });
      assert.equal(missing.body.taskStatus, 'failed');
      const [sourceAccount] = await admin.query(
        'SELECT attributes FROM accounts WHERE tenant_id=$1 AND application_id=$2 AND external_id=$3',
        [tenant.id, hr.id, 'EMP01001'],
      );
      assert.equal(sourceAccount.attributes.displayName, 'Updated Employee');
    } finally {
      await app.close();
      await admin.destroy();
    }
  },
);

test('demo source and target mappings populate useful identity and account attributes', async () => {
  validatePolicyConfiguration(demoTargetPolicy);
  const account = csvSnapshot(demoCsv(0), demoConnector).accounts[0];
  const transforms = new TransformService();
  const source = await transforms.evaluate('demo', 'test', account.attributes, demoSourceMappings);
  assert.equal(source.mapped.employeeId, 'EMP00001');
  assert.equal(source.mapped.fte, 0.8);
  const target = await transforms.evaluate(
    'demo',
    'test',
    {
      identity: {
        displayName: ' Alex Bakker ',
        email: 'EMPLOYEE0001@DEMO.EXAMPLE.TEST',
        attributes: source.mapped,
      },
    },
    demoTargetMappings,
  );
  assert.equal(target.mapped.username, 'employee0001@demo.example.test');
  assert.equal(target.mapped.displayName, 'Alex Bakker');
  assert.equal(target.mapped.department, 'Engineering');
  assert.equal(target.mapped.fte, 0.8);
  assert.equal(Object.keys(target.mapped).length, 13);
});

test('managed creation keeps bootstrap and demo failure inside one transaction', async () => {
  const tenant = { id: randomUUID(), name: 'Demo', user_id: randomUUID() };
  const failure = new Error('Demo initialization failed');
  let attempts = 0;
  const manager = {
    query: async (sql: string, args?: unknown[]) => {
      if (sql.includes('manager_tenants')) {
        assert.deepEqual(args, ['session-hash', 'Demo']);
        return [tenant];
      }
      // The next seed query fails after bootstrap, and must reject the transaction callback.
      throw failure;
    },
  };
  const source = {
    transaction: async (work: (manager: unknown) => Promise<unknown>) => {
      attempts++;
      return work(manager);
    },
  };
  assert.deepEqual(await createManagedTenant(source as any, 'session-hash', 'Demo'), tenant);
  await assert.rejects(createManagedTenant(source as any, 'session-hash', 'Demo', true), failure);
  assert.equal(attempts, 2);
});

test('demo metrics are deterministic, partition observed access and end at real state', () => {
  const final = {
    uncorrelatedAccounts: 4,
    totalAccounts: 200,
    observedMemberships: 500,
    roleExplained: 300,
    directOnly: 50,
    unexplained: 100,
    uncorrelatedMemberships: 50,
    roleDesired: 330,
    roleDesiredNotObserved: 30,
    desiredTargets: 400,
    desiredObserved: 350,
  };
  const series = demoMetricSeries(final);
  assert.equal(series.length, 61);
  assert.deepEqual(series.at(-1), final);
  assert.deepEqual(series, demoMetricSeries(final));
  for (const sample of series) {
    assert.equal(
      sample.roleExplained +
        sample.directOnly +
        sample.unexplained +
        sample.uncorrelatedMemberships,
      sample.observedMemberships,
    );
    assert.ok(sample.desiredObserved <= sample.desiredTargets);
    assert.ok(sample.desiredObserved <= sample.roleExplained + sample.directOnly);
    assert.ok(sample.roleDesired <= sample.desiredTargets);
    assert.ok(sample.uncorrelatedAccounts <= sample.totalAccounts);
  }
});
