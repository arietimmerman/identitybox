import { emptyPolicyConfiguration } from '../../src/contracts/provisioning-policies';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { DataSource } from 'typeorm';
import { TenantContext } from '../../src/platform/database/tenant-context';

test(
  'status changes durably queue tenant-scoped lifecycle actions only for linked accounts',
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
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Lifecycle ${randomUUID()}`,
      ]);
      const context = new TenantContext(db);
      const run = (work: (m: any) => Promise<any>) =>
        context.run(tenant.id, randomUUID(), work, 'lifecycle-test');
      const { identity, app } = await run(async (m) => {
        const [identity] = await m.query(
          "INSERT INTO identities(tenant_id,display_name,kind) VALUES($1,'Subject','human') RETURNING id",
          [tenant.id],
        );
        const [app] = await m.query(
          `INSERT INTO applications(tenant_id,name,connector_type,provisioning_policy) VALUES($1,'Target','scim',$2) RETURNING id`,
          [
            tenant.id,
            JSON.stringify({
              ...emptyPolicyConfiguration(),
              lifecyclePolicies: [
                {
                  identityType: 'human',
                  accountType: 'user',
                  enabled: true,
                  rules: [
                    { toStatus: 'active', action: 'enable' },
                    { toStatus: 'inactive', action: 'disable' },
                    { toStatus: 'archived', action: 'delete' },
                  ],
                },
              ],
            }),
          ],
        );
        // An enabled application without an account must not receive lifecycle provisioning.
        await m.query(
          `INSERT INTO applications(tenant_id,name,connector_type,provisioning_policy) VALUES($1,'No account','scim',$2)`,
          [
            tenant.id,
            JSON.stringify({
              ...emptyPolicyConfiguration(),
              lifecyclePolicies: [
                {
                  identityType: 'human',
                  accountType: 'user',
                  enabled: true,
                  rules: [{ toStatus: 'inactive', action: 'disable' }],
                },
              ],
            }),
          ],
        );
        await m.query(
          "INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username) VALUES($1,$2,$3,'remote','subject')",
          [tenant.id, app.id, identity.id],
        );
        return { identity, app };
      });
      for (const status of ['inactive', 'active', 'archived']) {
        await run((m) =>
          m.query('UPDATE identities SET status=$3 WHERE tenant_id=$1 AND id=$2', [
            tenant.id,
            identity.id,
            status,
          ]),
        );
      }
      // Ordinary attribute changes and no-op status writes must not produce lifecycle operations.
      await run((m) =>
        m.query(
          "UPDATE identities SET attributes='{}',status=status WHERE tenant_id=$1 AND id=$2",
          [tenant.id, identity.id],
        ),
      );
      const rows = await run((m) =>
        m.query('SELECT * FROM provisioning_operations WHERE tenant_id=$1 ORDER BY created_at', [
          tenant.id,
        ]),
      );
      assert.deepEqual(
        rows.map((r: any) => r.action),
        ['disable', 'enable', 'delete'],
      );
      assert.ok(
        rows.every(
          (r: any) =>
            r.application_id === app.id &&
            r.origin.type === 'lifecycle' &&
            r.origin.actor === 'lifecycle-test' &&
            r.origin.sourceId === identity.id,
        ),
      );

      // Explicit rules target every account of each type, and preserve transition conditions.
      await run(async (m) => {
        await m.query(
          'UPDATE applications SET provisioning_policy=$3 WHERE tenant_id=$1 AND id=$2',
          [
            tenant.id,
            app.id,
            JSON.stringify({
              ...emptyPolicyConfiguration(),
              lifecyclePolicies: [
                {
                  identityType: 'human',
                  accountType: 'user',
                  enabled: true,
                  rules: [{ fromStatus: 'archived', toStatus: 'active', action: 'enable' }],
                },
                {
                  identityType: 'human',
                  accountType: 'service',
                  enabled: true,
                  rules: [{ toStatus: 'active', action: 'disable' }],
                },
              ],
            }),
          ],
        );
        await m.query(
          "INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,account_type) VALUES($1,$2,$3,'remote-2','subject-2','user'),($1,$2,$3,'service','service','service')",
          [tenant.id, app.id, identity.id],
        );
        await m.query("UPDATE identities SET status='active' WHERE tenant_id=$1 AND id=$2", [
          tenant.id,
          identity.id,
        ]);
      });
      const explicit = await run((m) =>
        m.query(
          "SELECT action,payload FROM provisioning_operations WHERE tenant_id=$1 AND payload->>'previousIdentityStatus'='archived'",
          [tenant.id],
        ),
      );
      assert.equal(explicit.length, 3);
      assert.equal(new Set(explicit.map((row: any) => row.payload.accountId)).size, 3);
      assert.equal(
        explicit.filter((row: any) => row.action === 'enable' && row.payload.accountType === 'user')
          .length,
        2,
      );
      assert.equal(
        explicit.filter(
          (row: any) => row.action === 'disable' && row.payload.accountType === 'service',
        ).length,
        1,
      );
      // No rule matches inactive. Empty scopes never imply actions.
      await run(async (m) => {
        await m.query("UPDATE identities SET status='inactive' WHERE tenant_id=$1 AND id=$2", [
          tenant.id,
          identity.id,
        ]);
        await m.query(
          "UPDATE applications SET provisioning_policy=jsonb_set(provisioning_policy,'{lifecyclePolicies}','[]') WHERE tenant_id=$1 AND id=$2",
          [tenant.id, app.id],
        );
        await m.query("UPDATE identities SET status='active' WHERE tenant_id=$1 AND id=$2", [
          tenant.id,
          identity.id,
        ]);
      });
      const [count] = await run((m) =>
        m.query('SELECT count(*)::int AS total FROM provisioning_operations WHERE tenant_id=$1', [
          tenant.id,
        ]),
      );
      assert.equal(count.total, 6);
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
