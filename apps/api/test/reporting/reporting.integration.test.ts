import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { identityQuery } from '../../src/contracts/identities';
import { AuthGuard } from '../../src/modules/authentication/auth.guard';
import { TenantAdminGuard } from '../../src/modules/authentication/tenant-admin.guard';
import { Identities } from '../../src/modules/identities/identities.service';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import { Definition, emptyFilter, parseExpression } from '../../src/modules/reporting/query';
import {
  ReportingController,
  ReportsController,
} from '../../src/modules/reporting/reporting.operations';
import { Reporting } from '../../src/modules/reporting/reporting.service';
import { Role } from '../../src/modules/roles/role.entity';
import { Roles } from '../../src/modules/roles/roles.service';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { TransformService } from '../../src/platform/transforms/service';
const definition = (filter = 'true'): Definition => ({
  version: 1,
  dataset: 'identities',
  filter: parseExpression(filter),
  columns: ['displayName', 'accounts.count', 'roles.count'],
  groups: [],
  measures: [],
  order: [],
});
test('every reporting controller requires authentication and tenant administration', () => {
  for (const controller of [ReportingController, ReportsController])
    assert.deepEqual(Reflect.getMetadata('__guards__', controller), [AuthGuard, TenantAdminGuard]);
});
test(
  'PostgreSQL reporting: scopes, summaries, attributes, ownership, revisions and export',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const { DataSource } = await import('typeorm');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const source = await new DataSource(databaseOptions()).initialize();
    const service = new Reporting(new TenantContext(source));
    try {
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        'Reporting ' + randomUUID(),
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        'Reporting foreign ' + randomUUID(),
      ]);
      const [owner] = await admin.query(
        'INSERT INTO users(tenant_id,email) VALUES($1,$2) RETURNING id',
        [tenant.id, randomUUID() + '@example.test'],
      );
      const [reader] = await admin.query(
        'INSERT INTO users(tenant_id,email) VALUES($1,$2) RETURNING id',
        [tenant.id, randomUUID() + '@example.test'],
      );
      const [alice] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name,status,attributes) VALUES($1,'Alice','inactive','{\"cost\":0,\"enabled\":false}') RETURNING id",
        [tenant.id],
      );
      await admin.query(
        "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Bob'),($2,'Foreign')",
        [tenant.id, other.id],
      );
      const [app] = await admin.query(
        "INSERT INTO applications(tenant_id,name) VALUES($1,'HR') RETURNING id",
        [tenant.id],
      );
      await admin.query(
        "INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,status) VALUES($1,$2,$3,'one','one','active'),($1,$2,$3,'two','two','disabled')",
        [tenant.id, app.id, alice.id],
      );
      const [role] = await admin.query(
        "INSERT INTO roles(tenant_id,name) VALUES($1,'Parent') RETURNING id",
        [tenant.id],
      );
      const [child] = await admin.query(
        "INSERT INTO roles(tenant_id,name) VALUES($1,'Child') RETURNING id",
        [tenant.id],
      );
      await admin.query(
        'INSERT INTO role_inclusions(tenant_id,role_id,included_role_id) VALUES($1,$2,$3)',
        [tenant.id, role.id, child.id],
      );
      await admin.query(
        "INSERT INTO role_assignments(tenant_id,identity_id,role_id,source) VALUES($1,$2,$3,'manual')",
        [tenant.id, alice.id, role.id],
      );
      const run = async (d: Definition, extra = {}) =>
        (await service.query(tenant.id, owner.id, { definition: d, ...extra })) as any;
      const accountNames = await run({
        ...definition(),
        dataset: 'accounts',
        columns: ['username', 'identityName', 'applicationName'],
      });
      assert.equal(accountNames.total, 2);
      for (const row of accountNames.items) {
        assert.equal(row.values.identityName, 'Alice');
        assert.equal(row.values.applicationName, 'HR');
      }
      const [bob] = await admin.query(
        "SELECT id FROM identities WHERE tenant_id=$1 AND display_name='Bob'",
        [tenant.id],
      );
      const [foreignIdentity] = await admin.query('SELECT id FROM identities WHERE tenant_id=$1', [
        other.id,
      ]);
      const [group] = await admin.query(
        "INSERT INTO workgroups(tenant_id,name,description) VALUES($1,'Owners','Shared ownership') RETURNING id",
        [tenant.id],
      );
      await admin.query(
        "INSERT INTO workgroups(tenant_id,name) VALUES($1,'Empty'),($2,'Foreign workgroup')",
        [tenant.id, other.id],
      );
      await admin.query(
        'INSERT INTO workgroup_members(tenant_id,workgroup_id,identity_id) VALUES($1,$2,$3),($1,$2,$4)',
        [tenant.id, group.id, alice.id, bob.id],
      );
      await admin.query('UPDATE applications SET owner_workgroup_id=$1 WHERE id=$2', [
        group.id,
        app.id,
      ]);
      const workgroups: Definition = {
        ...definition(),
        dataset: 'workgroups',
        columns: ['name', 'description', 'members.count', 'applications.count'],
        order: [{ field: 'name', direction: 'ASC' }],
      };
      const workgroupPage = await run(workgroups, { limit: 1, offset: 1 });
      assert.equal(workgroupPage.total, 2);
      assert.equal(workgroupPage.items[0].values.name, 'Owners');
      assert.equal(Number(workgroupPage.items[0].values['members.count']), 2);
      assert.equal(Number(workgroupPage.items[0].values['applications.count']), 1);
      const filteredGroups = await run({
        ...workgroups,
        filter: parseExpression('members.any(displayName = "Alice" AND status = "inactive")'),
      });
      assert.equal(filteredGroups.total, 1);
      const emptyGroups = await run({
        ...workgroups,
        filter: parseExpression('members.none(true)'),
      });
      assert.equal(emptyGroups.total, 1);
      assert.equal(emptyGroups.items[0].values.name, 'Empty');
      const memberDetail = await run({
        ...workgroups,
        detail: { path: 'members', filter: emptyFilter() },
        columns: ['name', 'detail.displayName'],
        filter: parseExpression('name = "Owners"'),
      });
      assert.equal(memberDetail.total, 2);
      const summaryGroups = await run({
        ...workgroups,
        groups: [],
        measures: [{ op: 'sum', field: 'members.count' }],
        order: [],
      });
      assert.equal(Number(summaryGroups.items[0].values.measure0), 2);
      const groupExport: any = await service.query(
        tenant.id,
        owner.id,
        { definition: workgroups },
        true,
      );
      assert.match(groupExport.csv, /Owners/);
      assert.ok(!groupExport.csv.includes('Foreign workgroup'));
      const membershipIdentities = await run(definition('workgroups.any(name = "Owners")'));
      assert.equal(membershipIdentities.total, 2);
      const [workflow] = await admin.query(
        "INSERT INTO access_workflows(tenant_id,name,steps) VALUES($1,'Approval snapshot','[]') RETURNING id",
        [tenant.id],
      );
      const [accessRequest] = await admin.query(
        'INSERT INTO access_requests(tenant_id,requester_identity_id) VALUES($1,$2) RETURNING id',
        [tenant.id, alice.id],
      );
      await admin.query(
        'INSERT INTO access_requests(tenant_id,requester_identity_id) VALUES($1,$2)',
        [other.id, foreignIdentity.id],
      );
      for (const [identity, target, status] of [
        [alice.id, role.id, 'approved'],
        [bob.id, child.id, 'pending'],
      ]) {
        const [item] = await admin.query(
          "INSERT INTO access_request_items(tenant_id,request_id,identity_id,target_role_id,workflow_id,workflow_steps,status) VALUES($1,$2,$3,$4,$5,'[]',$6) RETURNING id",
          [tenant.id, accessRequest.id, identity, target, workflow.id, status],
        );
        await admin.query(
          'INSERT INTO access_approvals(tenant_id,item_id,step_index,approver_identity_id,status,comment,decided_at) VALUES($1,$2,0,$3,$4,$5,$6)',
          [
            tenant.id,
            item.id,
            alice.id,
            status,
            status === 'approved' ? 'Reviewed' : null,
            status === 'approved' ? new Date() : null,
          ],
        );
      }
      const requestsDefinition: Definition = {
        ...definition(),
        dataset: 'accessRequests',
        columns: ['id', 'requesterName', 'items.count'],
        filter: emptyFilter(),
      };
      const requestsResult = await run(requestsDefinition);
      assert.equal(requestsResult.total, 1);
      assert.equal(requestsResult.items[0].values.requesterName, 'Alice');
      assert.equal(requestsResult.items[0].values['items.count'], 2);
      requestsDefinition.filter = parseExpression(
        'items.any(recipientName = "Alice" AND approvals.any(status = "pending"))',
      );
      assert.equal((await run(requestsDefinition)).total, 0);
      requestsDefinition.filter = parseExpression(
        'items.any(recipientName = "Bob" AND approvals.any(status = "pending"))',
      );
      assert.equal((await run(requestsDefinition)).total, 1);
      const itemsDefinition: Definition = {
        ...requestsDefinition,
        dataset: 'requestItems',
        filter: emptyFilter(),
        columns: ['requesterName', 'recipientName', 'targetName', 'approvals.count'],
      };
      const itemResults = await run(itemsDefinition);
      assert.equal(itemResults.total, 2);
      assert.deepEqual(itemResults.items.map((r: any) => r.values.targetName).sort(), [
        'Child',
        'Parent',
      ]);
      const approvalsDefinition: Definition = {
        ...requestsDefinition,
        dataset: 'approvals',
        filter: parseExpression('status = "pending"'),
        columns: ['approverName', 'status', 'decidedAt', 'comment'],
      };
      assert.equal((await run(approvalsDefinition)).total, 1);
      const decisions = await run({
        ...approvalsDefinition,
        filter: parseExpression('status = "approved"'),
      });
      assert.equal(decisions.items[0].values.comment, 'Reviewed');
      assert.ok(decisions.items[0].values.decidedAt);
      const requestSummary = await run({
        ...requestsDefinition,
        filter: emptyFilter(),
        groups: ['status'],
        measures: [{ op: 'distinct' }],
      });
      assert.equal(requestSummary.total, 1);
      const requestExport = (await service.query(
        tenant.id,
        owner.id,
        { definition: itemsDefinition },
        true,
      )) as any;
      assert.equal(requestExport.total, 2);
      assert.ok(requestExport.csv.includes('Bob'));
      const all = await run(definition());
      assert.equal(all.total, 2);
      const aliceResult = all.items.find((item: any) => item.values.displayName === 'Alice');
      assert.equal(aliceResult.values['accounts.count'], 2);
      assert.equal(aliceResult.values['roles.count'], 2);
      assert.equal(
        (await run(definition('accounts.any(status = "active" AND username = "two")'))).total,
        0,
      );
      assert.equal(
        (
          await run(
            definition('accounts.any(status = "active") AND accounts.any(username = "two")'),
          )
        ).total,
        1,
      );
      assert.equal((await run(definition('roles.any(name = "Child")'))).total, 1);
      assert.equal((await run(definition('assignedRoles.any(name = "Child")'))).total, 0);
      assert.equal(
        (await run(definition('accounts.none(true)'))).items[0].values.displayName,
        'Bob',
      );
      const detailed = definition();
      detailed.detail = { path: 'accounts', filter: emptyFilter() };
      detailed.columns = ['displayName', 'detail.username'];
      assert.equal((await run(detailed)).total, 3);
      detailed.groups = ['status'];
      detailed.measures = [{ op: 'distinct' }, { op: 'count' }];
      const grouped = await run(detailed);
      const inactive = grouped.items.find((r: any) => r.values.status === 'inactive');
      assert.equal(inactive.values.measure0, 1);
      assert.equal(inactive.values.measure1, 2);
      const counts = definition();
      counts.groups = ['status'];
      counts.measures = [{ op: 'sum', field: 'accounts.count' }];
      assert.equal(
        (await run(counts)).items.find((r: any) => r.values.status === 'inactive').values.measure0,
        2,
      );
      assert.equal((await run(definition(), { offset: 100 })).total, 2);
      assert.equal(
        (
          await run({
            ...definition(),
            columns: ['id'],
            filter: parseExpression('id = "not-a-uuid"'),
          })
        ).total,
        0,
      );
      await admin.query(
        "INSERT INTO identity_attribute_definitions(tenant_id,identity_type,key,display_name,data_type) VALUES($1,'human','cost','Cost','number'),($1,'human','enabled','Enabled','boolean')",
        [tenant.id],
      );
      const catalog: any = await service.catalog(tenant.id, owner.id);
      const cost = catalog.identities.fields.find((f: any) => f.label === 'Cost (human)').key;
      const custom = definition();
      custom.columns = [cost];
      custom.groups = [cost];
      custom.measures = [{ op: 'distinct' }];
      assert.equal(
        (await run(custom)).items.find((r: any) => r.values[cost] === 0).values.measure0,
        1,
      );
      const saved: any = await service.save(tenant.id, owner.id, {
        definition: definition(),
        name: 'Saved',
        description: 'Test',
        visibility: 'private',
      });
      assert.equal((await service.list(tenant.id, reader.id)).length, 0);
      await assert.rejects(() => service.get(tenant.id, reader.id, saved.id), /not found/);
      const shared: any = await service.save(
        tenant.id,
        owner.id,
        { ...saved, visibility: 'shared' },
        saved.id,
      );
      assert.equal(shared.version, saved.version + 1);
      assert.equal((await service.list(tenant.id, reader.id)).length, 1);
      await assert.rejects(
        () => service.save(tenant.id, reader.id, { ...shared, name: 'Overwrite' }, saved.id),
        /not found/,
      );
      await assert.rejects(
        () => service.save(tenant.id, owner.id, { ...saved, name: 'Stale' }, saved.id),
        /changed/,
      );
      await assert.rejects(() => service.get(other.id, owner.id, saved.id), /not found/);
      const exported: any = await service.query(
        tenant.id,
        owner.id,
        { definition: definition() },
        true,
      );
      assert.equal(exported.total, 2);
      assert.match(exported.csv, /Alice/);
      assert.ok(!exported.csv.includes('Foreign'));
      await service.remove(tenant.id, owner.id, saved.id, { version: shared.version });
      await assert.rejects(() => service.get(tenant.id, owner.id, saved.id), /not found/);
      // The directory, report and background assignment evaluator must agree on a cohort.
      const context = new TenantContext(source);
      const directory = new Identities(context);
      const roles = new Roles(context, {} as TransformService, {} as Provisioning);
      for (const text of [
        'accounts.none(true)',
        'accounts.any(status = "active")',
        `${cost} = 0`,
        'true',
      ]) {
        const filter = parseExpression(text);
        const report = await run(definition(text));
        const page = await directory.list(
          tenant.id,
          owner.id,
          identityQuery.parse({ filter: JSON.stringify(filter) }),
        );
        assert.deepEqual(
          page.items.map((i) => i.id).sort(),
          report.items.map((i: any) => i.id).sort(),
        );
        const savedRole = await roles.save(tenant.id, owner.id, {
          name: 'Cohort ' + randomUUID(),
          assignmentRule: { type: 'filter', filter },
        });
        await roles.run(tenant.id, owner.id, async (m) => {
          await roles.reconcile(m, tenant.id, savedRole as Role, owner.id, false);
        });
        const assigned = await admin.query(
          "SELECT identity_id FROM role_assignments WHERE tenant_id=$1 AND role_id=$2 AND status='active'",
          [tenant.id, savedRole.id],
        );
        assert.deepEqual(
          assigned.map((r: any) => r.identity_id).sort(),
          page.items
            .filter((i) => i.status === 'active')
            .map((i) => i.id)
            .sort(),
        );
        // A later evaluation revokes rule grants, while manual access remains intact.
        savedRole.assignmentRule = { type: 'filter', filter: parseExpression('false') };
        await roles.run(tenant.id, owner.id, (m) =>
          roles.reconcile(m, tenant.id, savedRole as Role, owner.id, false),
        );
        const [remaining] = await admin.query(
          "SELECT count(*)::int AS count FROM role_assignments WHERE tenant_id=$1 AND role_id=$2 AND status='active'",
          [tenant.id, savedRole.id],
        );
        assert.equal(remaining.count, 0);
      }
      const [manualGrant] = await admin.query(
        'SELECT status FROM role_assignments WHERE tenant_id=$1 AND role_id=$2 AND identity_id=$3',
        [tenant.id, role.id, alice.id],
      );
      assert.equal(manualGrant.status, 'active');
      await admin.query(
        "INSERT INTO identity_types(tenant_id,key,display_name,statuses) VALUES($1,'human','Human','[\"active\",\"on_leave\"]') ON CONFLICT (tenant_id,key) DO UPDATE SET statuses=EXCLUDED.statuses",
        [tenant.id],
      );
      const statusOptions = await service.values(tenant.id, owner.id, {
        dataset: 'identities',
        field: 'status',
        search: '',
      });
      assert.ok(statusOptions.items.includes('on_leave'));
      assert.ok(statusOptions.items.includes('inactive'));
      assert.deepEqual(
        (
          await service.values(tenant.id, owner.id, {
            dataset: 'identities',
            field: cost,
            search: '',
          })
        ).items,
        [0],
      );
      const enabled = catalog.identities.fields.find((f: any) => f.label === 'Enabled (human)').key;
      assert.deepEqual(
        (
          await service.values(tenant.id, owner.id, {
            dataset: 'identities',
            field: enabled,
            search: '',
          })
        ).items,
        [false, true],
      );
      assert.deepEqual(
        (
          await service.values(tenant.id, owner.id, {
            dataset: 'identities',
            field: 'displayName',
            search: 'Foreign',
          })
        ).items,
        [],
      );
      assert.deepEqual(
        (
          await service.values(tenant.id, owner.id, {
            dataset: 'accounts',
            field: 'username',
            search: 'two',
          })
        ).items,
        ['two'],
      );
      await admin.query(
        "INSERT INTO identity_attribute_definitions(tenant_id,identity_type,key,display_name,data_type,multi_valued) VALUES($1,'human','offices','Offices','string',true)",
        [tenant.id],
      );
      await admin.query(
        'UPDATE identities SET attributes=attributes || $3::jsonb WHERE tenant_id=$1 AND id=$2',
        [
          tenant.id,
          alice.id,
          JSON.stringify({ offices: ['London', 'Paris', null, 123, { secret: true }] }),
        ],
      );
      const updatedCatalog: any = await service.catalog(tenant.id, owner.id);
      const offices = updatedCatalog.identities.fields.find(
        (f: any) => f.label === 'Offices (human)',
      ).key;
      assert.deepEqual(
        (
          await service.values(tenant.id, owner.id, {
            dataset: 'identities',
            field: offices,
            search: '',
          })
        ).items,
        ['London', 'Paris'],
      );
      await assert.rejects(
        service.values(tenant.id, owner.id, {
          dataset: 'applications',
          field: 'connectorConfig',
          search: '',
        }),
        /supported dataset/,
      );
      const obsolete = definition();
      obsolete.columns = [cost];
      await admin.query(
        "DELETE FROM identity_attribute_definitions WHERE tenant_id=$1 AND key='cost'",
        [tenant.id],
      );
      await assert.rejects(() => run(obsolete), /Unknown field/);
      // Planner smoke check: the real PostgreSQL compiler accepts each relationship direction.
      for (const [dataset, d] of Object.entries(catalog) as [string, any][])
        for (const relationship of Object.keys(d.relations))
          await run({
            version: 1,
            dataset,
            filter: parseExpression(`${relationship}.any(true)`),
            columns: ['id'],
            groups: [],
            measures: [],
            order: [],
          });
    } finally {
      await source.destroy();
      await admin.destroy();
    }
  },
);
test('execution rejects invalid pagination and translates database timeouts without partial exports', async () => {
  const fakeManager = {
    query: async (sql: string) => {
      if (sql.startsWith('SET LOCAL')) return [];
      if (sql.startsWith('SELECT identity_type')) return [];
      if (sql.startsWith('SELECT')) return Array(10001).fill({ v0: 'Alice' });
      throw new Error('Unexpected SQL');
    },
  };
  const context = {
    run: async (_tenant: string, _id: string, work: (m: any) => Promise<any>) => work(fakeManager),
  } as TenantContext;
  const service = new Reporting(context);
  await assert.rejects(
    () => service.query('t', 'u', { definition: definition(), limit: 101 }),
    /Invalid page/,
  );
  await assert.rejects(
    () => service.query('t', 'u', { definition: definition(), offset: -1 }),
    /Invalid page/,
  );
  await assert.rejects(() => service.query('t', 'u', { definition: definition() }, true), /10,000/);
  fakeManager.query = async () => {
    throw { code: '57014' };
  };
  await assert.rejects(
    () => service.query('t', 'u', { definition: definition() }),
    /took too long/,
  );
});
