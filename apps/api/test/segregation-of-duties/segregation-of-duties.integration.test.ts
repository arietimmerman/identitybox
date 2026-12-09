import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import { SegregationOfDuties } from '../../src/modules/segregation-of-duties/segregation-of-duties.service';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { TransformService } from '../../src/platform/transforms/service';

test(
  'duty policies, recursive and observed access, atomic request prevention, approval recheck, RLS and resumable scans',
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
    try {
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        'Duties ' + randomUUID(),
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        'Duties other ' + randomUUID(),
      ]);
      const context = new TenantContext(db),
        duties = new SegregationOfDuties(context, db);
      const run = <T>(work: (m: any) => Promise<T>) => duties.run(tenant.id, 'test:duties', work);
      const f: any = await run(async (m) => {
        const people = [];
        for (const name of ['Subject', 'Reviewer', 'Concurrent'])
          people.push(
            (
              await m.query(
                'INSERT INTO identities(tenant_id,display_name,email) VALUES($1,$2,$3) RETURNING *',
                [tenant.id, name, randomUUID() + '@test.example'],
              )
            )[0],
          );
        const users = [];
        for (const p of people)
          users.push(
            (
              await m.query(
                'INSERT INTO users(tenant_id,email,identity_id) VALUES($1,$2,$3) RETURNING id',
                [tenant.id, p.email, p.id],
              )
            )[0],
          );
        const [app] = await m.query(
          'INSERT INTO applications(tenant_id,name) VALUES($1,$2) RETURNING id',
          [tenant.id, 'Finance'],
        );
        const auth = [];
        for (const name of ['Create suppliers', 'Approve payments', 'Unrelated'])
          auth.push(
            (
              await m.query(
                "INSERT INTO authorizations(tenant_id,application_id,external_id,name,kind) VALUES($1,$2,$3,$3,'permission') RETURNING id",
                [tenant.id, app.id, name],
              )
            )[0],
          );
        const roles = [];
        for (const name of ['Finance parent', 'Supplier operator', 'Unused'])
          roles.push(
            (
              await m.query('INSERT INTO roles(tenant_id,name) VALUES($1,$2) RETURNING id', [
                tenant.id,
                name,
              ])
            )[0],
          );
        await m.query(
          'INSERT INTO role_inclusions(tenant_id,role_id,included_role_id) VALUES($1,$2,$3)',
          [tenant.id, roles[0].id, roles[1].id],
        );
        await m.query(
          'INSERT INTO role_authorizations(tenant_id,role_id,authorization_id) VALUES($1,$2,$3)',
          [tenant.id, roles[1].id, auth[0].id],
        );
        const steps = [
          {
            type: 'approval',
            mode: 'serial',
            approvers: [{ type: 'identity', identityId: people[1].id }],
          },
          { type: 'notification', recipients: [{ type: 'subject' }] },
        ];
        const [workflow] = await m.query(
          'INSERT INTO access_workflows(tenant_id,name,steps) VALUES($1,$2,$3) RETURNING id',
          [tenant.id, 'Approval', JSON.stringify(steps)],
        );
        for (const a of auth)
          await m.query(
            'INSERT INTO access_workflow_bindings(tenant_id,target_authorization_id,workflow_id) VALUES($1,$2,$3)',
            [tenant.id, a.id, workflow.id],
          );
        return { people, users, app, auth, roles };
      });
      await admin.transaction(async (m) => {
        await m.query("SELECT set_config('app.tenant_id',$1,true)", [tenant.id]);
        await m.query('SELECT initialize_platform_application($1,$2)', [tenant.id, f.users[1].id]);
      });
      const left = { targetType: 'authorization' as const, targetId: f.auth[0].id },
        right = { targetType: 'authorization' as const, targetId: f.auth[1].id };
      const body = {
        name: 'Supplier payments',
        description: 'Separate creation and approval',
        active: true,
        left: [left],
        right: [right],
      };
      const policy = await duties.save(tenant.id, 'test', body);
      assert.equal((await duties.list(tenant.id, 'test', {})).items.length, 1);
      assert.equal((await duties.list(other.id, 'test', {})).items.length, 0);
      await assert.rejects(
        duties.save(tenant.id, 'test', { ...body, version: 999 }, policy.id),
        /changed/,
      );
      await assert.rejects(duties.save(other.id, 'test', body), /not found/);
      await run(async (m) => {
        assert.equal(
          (await duties.evaluate(m, tenant.id, [f.people[0].id], [left, right])).length,
          1,
          'cart checked as a whole',
        );
        await m.query(
          "INSERT INTO role_assignments(tenant_id,identity_id,role_id,source) VALUES($1,$2,$3,'test')",
          [tenant.id, f.people[0].id, f.roles[0].id],
        );
        const conflicts = await duties.evaluate(m, tenant.id, [f.people[0].id], [right]);
        assert.equal(conflicts.length, 1, 'nested role entitlement participates');
        assert.ok(conflicts[0].evidence.some((e: any) => e.basis === 'intended'));
        assert.ok(conflicts[0].evidence.some((e: any) => e.basis === 'proposed'));
        await m.query("UPDATE role_assignments SET status='revoked' WHERE tenant_id=$1", [
          tenant.id,
        ]);
        assert.equal((await duties.evaluate(m, tenant.id, [f.people[0].id], [right])).length, 0);
        await m.query(
          "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source,valid_from,valid_until) VALUES($1,$2,$3,'expired',now()-interval '2 days',now()-interval '1 day'),($1,$2,$3,'future',now()+interval '1 day',NULL)",
          [tenant.id, f.people[0].id, f.auth[0].id],
        );
        assert.equal(
          (await duties.evaluate(m, tenant.id, [f.people[0].id], [right])).length,
          0,
          'future and expired grants excluded',
        );
        const [account] = await m.query(
          "INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,status) VALUES($1,$2,$3,'subject','subject','disabled') RETURNING id",
          [tenant.id, f.app.id, f.people[0].id],
        );
        await m.query(
          "INSERT INTO account_authorizations(tenant_id,application_id,account_id,authorization_id,source) VALUES($1,$2,$3,$4,'test')",
          [tenant.id, f.app.id, account.id, f.auth[0].id],
        );
        assert.ok(
          (await duties.evaluate(m, tenant.id, [f.people[0].id], [right]))[0].evidence.some(
            (e: any) => e.basis === 'observed',
          ),
        );
      });
      const requests = new AccessRequests(
        context,
        new Provisioning(context, new TransformService(), db),
        duties,
      );
      await assert.rejects(
        requests.submit(tenant.id, f.users[0].id, {
          identityIds: [f.people[0].id],
          targets: [right],
        }),
        /Supplier payments/,
      );
      await run(async (m) =>
        assert.equal(
          (await m.query('SELECT * FROM access_requests WHERE tenant_id=$1', [tenant.id])).length,
          0,
          'blocked requests roll back',
        ),
      );
      // Two simultaneous opposing requests serialize on the subject. Exactly one survives.
      const submissions = await Promise.allSettled(
        [left, right].map((target) =>
          requests.submit(tenant.id, f.users[2].id, {
            identityIds: [f.people[2].id],
            targets: [target],
          }),
        ),
      );
      assert.equal(
        submissions.filter((r) => r.status === 'fulfilled').length,
        1,
        submissions
          .filter((r) => r.status === 'rejected')
          .map((r) => r.reason.message)
          .join('; '),
      );
      assert.equal(submissions.filter((r) => r.status === 'rejected').length, 1);
      const accepted: any = (
        submissions.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<any>
      ).value;
      const item = accepted.items[0];
      const opposite = item.targetId === left.targetId ? right : left;
      await run((m) =>
        m.query(
          "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source) VALUES($1,$2,$3,'changed-after-request')",
          [tenant.id, f.people[2].id, opposite.targetId],
        ),
      );
      await assert.rejects(
        requests.decide(tenant.id, f.users[1].id, item.approvals[0].id, { decision: 'approve' }),
        /Supplier payments/,
      );
      // A scan is durable, processes at most 200 subjects per pass, and persists results.
      await run(async (m) => {
        await m.query(
          "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source) VALUES($1,$2,$3,'test')",
          [tenant.id, f.people[0].id, right.targetId],
        );
        await m.query(
          "INSERT INTO identities(tenant_id,display_name) SELECT $1,'Batch '||s FROM generate_series(1,205) s",
          [tenant.id],
        );
      });
      const unrelated = await requests.submit(tenant.id, f.users[0].id, {
        identityIds: [f.people[0].id],
        targets: [{ targetType: 'authorization', targetId: f.auth[2].id }],
      });
      assert.equal(
        unrelated.items[0].status,
        'pending',
        'unrelated access remains requestable while existing conflicts are remediated',
      );
      const scan = await duties.queueScan(tenant.id, 'test');
      assert.equal((await duties.queueScan(tenant.id, 'test')).id, scan.id);
      await duties.drain();
      let findings = await duties.findings(tenant.id, 'test', {});
      assert.equal(findings.scan.status, 'running');
      assert.equal(findings.scan.processed_count, 200);
      await duties.drain();
      findings = await duties.findings(tenant.id, 'test', {});
      assert.equal(findings.scan.status, 'succeeded');
      assert.equal(findings.scan.processed_count, 208);
      assert.equal(findings.scan.violation_count, 1);
      assert.equal(findings.items[0].policy_name, 'Supplier payments');
      assert.equal((await duties.findings(other.id, 'test', {})).scan, null);
      const [{ count }] = await admin.query(
        "SELECT count(*) FROM audit_events WHERE tenant_id=$1 AND entity_type='duty_policies' AND actor='test'",
        [tenant.id],
      );
      assert.ok(Number(count) > 0);
      await duties.save(
        tenant.id,
        'test',
        { ...body, active: false, version: policy.version },
        policy.id,
      );
      await run(async (m) =>
        assert.equal(
          (await duties.evaluate(m, tenant.id, [f.people[0].id])).length,
          0,
          'inactive policies excluded',
        ),
      );

      await duties.save(tenant.id, 'test', {
        ...body,
        name: 'Conflicting roles',
        left: [{ targetType: 'role', targetId: f.roles[1].id }],
        right: [{ targetType: 'role', targetId: f.roles[2].id }],
      });
      await run(async (m) => {
        const parent = { targetType: 'role' as const, targetId: f.roles[0].id };
        assert.equal((await duties.evaluate(m, tenant.id, [f.people[0].id], [parent])).length, 0);
        assert.equal(
          (
            await duties.evaluate(
              m,
              tenant.id,
              [f.people[0].id],
              [parent, { targetType: 'role', targetId: f.roles[2].id }],
            )
          ).length,
          1,
          'proposed parent roles expand into role conflict groups',
        );
      });
      // Exercise exactly the operation client used by the configuration screen.
      const { createApp } = await import('../../src/main');
      const { createApiClient } = await import('../../src/contracts/api-client');
      process.env.NODE_ENV = 'development';
      const app = await createApp();
      try {
        await app.listen(0, '127.0.0.1');
        const origin = await app.getUrl();
        await admin.query(
          "INSERT INTO platform_memberships(tenant_id,user_id,permission_id) SELECT $1,$2,id FROM platform_permissions WHERE tenant_id=$1 AND capability='platform.admin' ON CONFLICT DO NOTHING",
          [tenant.id, f.users[1].id],
        );
        async function clientFor(person: any) {
          const response = await fetch(origin + '/auth/development-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': tenant.id },
            body: JSON.stringify({ email: person.email }),
          });
          assert.equal(response.status, 201);
          const { token } = (await response.json()) as any;
          return createApiClient(
            async <T>(
              path: string,
              input?: unknown,
              method?: string,
              headers?: Record<string, string>,
            ): Promise<T> => {
              const result = await fetch(origin + path, {
                method: method ?? 'GET',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Tenant-Id': tenant.id,
                  Authorization: `Bearer ${token}`,
                  ...headers,
                },
                body: input === undefined ? undefined : JSON.stringify(input),
              });
              const data = (await result.json()) as any;
              if (!result.ok) throw new Error(`${result.status}: ${data.detail ?? data.message}`);
              return data as T;
            },
          );
        }
        const userClient = await clientFor(f.people[0]);
        await assert.rejects(userClient('segregation-of-duties/policies'), /403/);
        const adminClient = await clientFor(f.people[1]);
        const created = await adminClient<any>('segregation-of-duties/policies', {
          ...body,
          name: 'Client policy',
        });
        const edited = await adminClient<any>(`segregation-of-duties/policies/${created.id}`, {
          ...body,
          name: 'Client policy',
          active: false,
          version: created.version,
        });
        assert.equal(edited.version, created.version + 1);
        const listed = await adminClient<any>(
          'segregation-of-duties/policies?search=Client&page=0',
        );
        assert.equal(listed.items.length, 1);
        assert.equal(listed.items[0].targets.length, 2);
        const schedule = await adminClient<any>('tasks/schedules', {
          kind: 'duty_scan',
          intervalMinutes: 60,
          enabled: true,
        });
        assert.equal(schedule.kind, 'duty_scan');
        const queued = await adminClient<any>(`tasks/schedules/${schedule.id}/run`, {});
        assert.equal(queued.status, 'queued');
        const monitor = await adminClient<any>('tasks');
        assert.ok(monitor.dutyScans.some((s: any) => s.id === queued.id));
        assert.equal((await adminClient<any>('segregation-of-duties/findings')).scan.id, queued.id);
      } finally {
        await app.close();
      }
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
