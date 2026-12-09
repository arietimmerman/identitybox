import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { DataSource } from 'typeorm';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { identityAccessQuery } from '../../src/modules/identities/identity-access.query';
import { accessCalculationCtes } from '../../src/modules/provisioning/access-calculation';
import { desiredAuthorizationTargets } from '../../src/modules/provisioning/access-fulfillment';

// Frozen pre-refactor query: independent compatibility oracle, not production code.
const previousTargetsSql = `WITH RECURSIVE assigned_roles(id) AS (
    SELECT role_id FROM role_assignments WHERE tenant_id=$1 AND identity_id=$2 AND role_accepts_identity_type($1,role_id,(SELECT kind FROM identities WHERE tenant_id=$1 AND id=$2)) AND status='active' AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now())
    UNION SELECT ri.included_role_id FROM role_inclusions ri JOIN assigned_roles ar ON ar.id=ri.role_id WHERE ri.tenant_id=$1
  ), targets AS (
    SELECT a.id,COALESCE(a.provisioning_account_type,p.provisioning_policy->>'defaultAccountType',p.provisioning_policy->>'accountType','user') AS "accountType"
    FROM authorizations a JOIN applications p ON p.tenant_id=a.tenant_id AND p.id=a.application_id
    JOIN authorization_assignments aa ON aa.tenant_id=a.tenant_id AND aa.authorization_id=a.id
    WHERE a.tenant_id=$1 AND a.application_id=$3 AND a.status='active' AND aa.identity_id=$2 AND aa.status='active' AND aa.valid_from<=now() AND (aa.valid_until IS NULL OR aa.valid_until>now())
    UNION
    SELECT a.id,COALESCE(ra.account_type,a.provisioning_account_type,p.provisioning_policy->>'defaultAccountType',p.provisioning_policy->>'accountType','user') AS "accountType"
    FROM authorizations a JOIN applications p ON p.tenant_id=a.tenant_id AND p.id=a.application_id
    JOIN role_authorizations ra ON ra.tenant_id=a.tenant_id AND ra.authorization_id=a.id JOIN assigned_roles ar ON ar.id=ra.role_id
    WHERE a.tenant_id=$1 AND a.application_id=$3 AND a.status='active'
  ) SELECT id,"accountType" FROM targets WHERE ($4::text IS NULL OR "accountType"=$4)`;

test(
  'displayed access and provisioning preserve effective grants and independent observations',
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
    const db = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const [tenant, other] = await admin.query(
        'INSERT INTO tenants(name) VALUES($1),($2) RETURNING id',
        [`Access ${randomUUID()}`, `Other ${randomUUID()}`],
      );
      const context = new TenantContext(db);
      await context.run(
        tenant.id,
        undefined,
        async (m) => {
          const t = tenant.id;
          const [subject] = await m.query(
            "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Subject') RETURNING id",
            [t],
          );
          const [app, app2] = await m.query(
            'INSERT INTO applications(tenant_id,name,provisioning_policy) VALUES($1,\'First\',\'{"defaultAccountType":"service","accountPolicies":[],"lifecyclePolicies":[],"attributeSyncPolicies":[]}\'),($1,\'Second\',\'{"defaultAccountType":"user","accountPolicies":[],"lifecyclePolicies":[],"attributeSyncPolicies":[]}\') RETURNING id',
            [t],
          );
          const entitlements: string[] = [];
          for (let i = 0; i < 6; i++) {
            const [a] = await m.query(
              "INSERT INTO authorizations(tenant_id,application_id,name,external_id,kind) VALUES($1,$2,$3,$3,'group') RETURNING id",
              [t, i === 5 ? app2.id : app.id, `Grant ${i}`],
            );
            entitlements.push(a.id);
          }
          const roles: string[] = [];
          for (const name of ['Root', 'Left', 'Right', 'Leaf']) {
            const [r] = await m.query(
              'INSERT INTO roles(tenant_id,name) VALUES($1,$2) RETURNING id',
              [t, name],
            );
            roles.push(r.id);
          }
          for (const [parent, child] of [
            [0, 1],
            [0, 2],
            [1, 3],
            [2, 3],
          ]) {
            await m.query(
              'INSERT INTO role_inclusions(tenant_id,role_id,included_role_id) VALUES($1,$2,$3)',
              [t, roles[parent], roles[child]],
            );
          }
          await m.query(
            "INSERT INTO role_authorizations(tenant_id,role_id,authorization_id,account_type) VALUES($1,$2,$3,NULL),($1,$2,$4,'admin')",
            [t, roles[3], entitlements[0], entitlements[1]],
          );
          await m.query(
            "UPDATE authorizations SET provisioning_account_type='service' WHERE id=$1",
            [entitlements[1]],
          );
          await m.query(
            "INSERT INTO role_assignments(tenant_id,identity_id,role_id,source) VALUES($1,$2,$3,'manual'),($1,$2,$3,'request')",
            [t, subject.id, roles[0]],
          );
          await m.query(
            "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source) VALUES($1,$2,$3,'manual'),($1,$2,$4,'manual'),($1,$2,$5,'manual')",
            [t, subject.id, entitlements[1], entitlements[4], entitlements[5]],
          );
          await m.query("UPDATE authorizations SET status='inactive' WHERE id=$1", [
            entitlements[4],
          ]);
          await m.query(
            "INSERT INTO role_assignments(tenant_id,identity_id,role_id,source,valid_from,valid_until,status) VALUES($1,$2,$3,'future',now()+interval '1 day',NULL,'active'),($1,$2,$3,'expired',now()-interval '1 day',now(),'active'),($1,$2,$3,'revoked',now(),NULL,'revoked')",
            [t, subject.id, roles[0]],
          );
          // now() is fixed within this transaction: exact activation and expiry boundaries.
          await m.query(
            "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source,valid_from,valid_until,status) VALUES($1,$2,$3,'future',now()+interval '1 day',NULL,'active'),($1,$2,$3,'expired',now()-interval '1 day',now(),'active'),($1,$2,$3,'revoked',now(),NULL,'revoked')",
            [t, subject.id, entitlements[2]],
          );
          const [account] = await m.query(
            "INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,status) VALUES($1,$2,$3,'observed','subject','active') RETURNING id",
            [t, app.id, subject.id],
          );
          await m.query(
            "INSERT INTO account_authorizations(tenant_id,application_id,account_id,authorization_id,source) VALUES($1,$2,$3,$4,'test'),($1,$2,$3,$5,'test')",
            [t, app.id, account.id, entitlements[0], entitlements[3]],
          );
          const view = async (
            kind = 'access',
            state = 'all',
            search = '',
            limit = 100,
            offset = 0,
            role: string | null = null,
          ) =>
            (
              await m.query(identityAccessQuery, [
                t,
                subject.id,
                kind,
                search,
                `%${search}%`,
                state,
                limit,
                offset,
                role,
              ])
            )[0];
          const parity = async () => {
            for (const application of [app, app2]) {
              const before = await m.query(previousTargetsSql, [
                t,
                subject.id,
                application.id,
                null,
              ]);
              const after = await desiredAuthorizationTargets(m, t, subject.id, application.id);
              const keys = (rows: { id: string; accountType: string }[]) =>
                rows.map((r) => `${r.id}:${r.accountType}`).sort();
              assert.deepEqual(keys(after), keys(before));
            }
            const targets = [
              ...(await desiredAuthorizationTargets(m, t, subject.id, app.id)),
              ...(await desiredAuthorizationTargets(m, t, subject.id, app2.id)),
            ];
            const result = await view();
            assert.deepEqual(
              result.items
                .filter((a: any) => a.desired)
                .map((a: any) => a.id)
                .sort(),
              [...new Set(targets.map((a) => a.id))].sort(),
            );
            return result;
          };
          let result = await parity();
          assert.equal(result.summary.desired, 3);
          // Independent assignments remain separate, while diamond paths do not multiply reasons.
          const overlap = result.items.find((a: any) => a.id === entitlements[1]);
          assert.equal(overlap.reasons.length, 3);
          assert.deepEqual(overlap.reasons.map((r: any) => r.type).sort(), [
            'authorization',
            'role',
            'role',
          ]);
          assert.equal(new Set(overlap.reasons.map((r: any) => r.id)).size, 3);
          assert.ok(overlap.reasons.every((r: any) => r.validFrom && r.validUntil === null));
          assert.equal(result.items.find((a: any) => a.id === entitlements[3]).reasons.length, 0);
          assert.equal(result.items.find((a: any) => a.id === entitlements[3]).state, 'unassigned');
          assert.deepEqual(await desiredAuthorizationTargets(m, t, subject.id, app.id, 'admin'), [
            { id: entitlements[1], accountType: 'admin' },
          ]);
          assert.deepEqual(
            (await desiredAuthorizationTargets(m, t, subject.id, app.id, 'service'))
              .map((a) => a.id)
              .sort(),
            entitlements.slice(0, 2).sort(),
          );
          assert.deepEqual(await desiredAuthorizationTargets(m, t, subject.id, app2.id), [
            { id: entitlements[5], accountType: 'user' },
          ]);
          await m.query(
            `UPDATE applications SET provisioning_policy=jsonb_set(provisioning_policy,'{defaultAccountType}','"service"') WHERE id=$1`,
            [app2.id],
          );
          assert.deepEqual(await desiredAuthorizationTargets(m, t, subject.id, app2.id), [
            { id: entitlements[5], accountType: 'service' },
          ]);
          await m.query(
            `UPDATE applications SET provisioning_policy=jsonb_set(provisioning_policy,'{defaultAccountType}','"user"') WHERE id=$1`,
            [app2.id],
          );
          const grants = await m.query(
            `WITH RECURSIVE ${accessCalculationCtes} SELECT * FROM contributing_grants WHERE assignment_type='role'`,
            [t, subject.id],
          );
          assert.equal(grants.length, 4); // Two origins, two targets, no diamond duplicates.
          assert.equal(new Set(grants.map((g: any) => g.assignment_id)).size, 2);
          assert.ok(grants.every((g: any) => g.root_role_id === roles[0]));
          assert.equal((await view('roles')).items[0].total, 2);
          assert.equal((await view('access', 'desired', 'Grant', 1, 1)).items.length, 1);
          assert.equal((await view('access', 'desired', 'Grant', 1, 1)).total, 3);
          assert.equal((await view('access', 'all', '', 100, 0, roles[0])).total, 2);
          // Two distinct roles plus one direct assignment explain one entitlement row.
          await m.query(
            "UPDATE role_assignments SET role_id=$3 WHERE tenant_id=$1 AND identity_id=$2 AND source='manual'",
            [t, subject.id, roles[1]],
          );
          let explained = (await view()).items.find((a: any) => a.id === entitlements[1]);
          assert.equal(explained.reasons.length, 3);
          assert.equal(
            new Set(
              explained.reasons.filter((r: any) => r.type === 'role').map((r: any) => r.roleId),
            ).size,
            2,
          );
          await m.query(
            "UPDATE role_assignments SET status='revoked' WHERE tenant_id=$1 AND identity_id=$2 AND source='manual'",
            [t, subject.id],
          );
          explained = (await view()).items.find((a: any) => a.id === entitlements[1]);
          assert.equal(explained.desired, true);
          assert.equal(explained.reasons.length, 2);
          await m.query(
            "UPDATE role_assignments SET status='active' WHERE tenant_id=$1 AND identity_id=$2 AND source='manual'",
            [t, subject.id],
          );
          // A nested policy change invalidates both root assignments without deleting them.
          await m.query('UPDATE roles SET eligible_identity_types=\'["workload"]\' WHERE id=$1', [
            roles[3],
          ]);
          const beforeReads = (
            await m.query(
              'SELECT count(*)::int AS n FROM provisioning_operations WHERE tenant_id=$1',
              [t],
            )
          )[0].n;
          result = await parity();
          assert.equal(result.summary.desired, 2);
          assert.equal(result.items.find((a: any) => a.id === entitlements[0]).state, 'unassigned');
          assert.equal(result.items.find((a: any) => a.id === entitlements[1]).desired, true);
          const ineffective = await view('roles', 'attention');
          assert.equal(ineffective.total, 2);
          assert.equal(ineffective.summary.roles, 2);
          assert.ok(
            ineffective.items.every(
              (r: any) =>
                !r.effective &&
                r.ineffectiveReason === 'identity_type_ineligible' &&
                r.total === 0 &&
                r.observed === 0,
            ),
          );
          assert.equal((await view('access', 'all', '', 100, 0, roles[0])).total, 0);
          assert.equal(
            (
              await m.query(
                'SELECT count(*)::int AS n FROM provisioning_operations WHERE tenant_id=$1',
                [t],
              )
            )[0].n,
            beforeReads,
          );
          // Change identity type after assignment creation; nested eligibility is re-evaluated.
          await m.query(
            "INSERT INTO identity_types(tenant_id,key,display_name,category,require_owner) VALUES($1,'workload','Workload','workload',false)",
            [t],
          );
          await m.query("UPDATE identities SET kind='workload' WHERE id=$1", [subject.id]);
          assert.equal((await parity()).summary.desired, 3);
          assert.ok(
            (await view('roles')).items.every(
              (r: any) => r.effective && r.ineffectiveReason === null,
            ),
          );
        },
        'test:access',
      );
      await context.run(
        other.id,
        undefined,
        async (m) => {
          const [subject] = await admin.query(
            'SELECT id FROM identities WHERE tenant_id=$1 LIMIT 1',
            [tenant.id],
          );
          assert.deepEqual(
            await desiredAuthorizationTargets(m, tenant.id, subject.id, randomUUID()),
            [],
          );
          const [result] = await m.query(identityAccessQuery, [
            tenant.id,
            subject.id,
            'access',
            '',
            '%',
            'all',
            25,
            0,
            null,
          ]);
          assert.equal(result.total, 0);
        },
        'test:rls',
      );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
