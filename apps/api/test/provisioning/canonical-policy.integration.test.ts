import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import {
  compilePolicies,
  emptyPolicyConfiguration,
  PolicyConfiguration,
} from '../../src/contracts/provisioning-policies';
import { createTenant } from '../../src/modules/tenants/tenant-create';
import { TenantContext } from '../../src/platform/database/tenant-context';
const skip = !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL;
test(
  'fresh canonical configuration, explicit lifecycle transitions, platform safeguards and tenant isolation',
  { skip },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize(),
      db = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const tenant = await createTenant(
        admin,
        'Canonical ' + randomUUID(),
        'owner-' + randomUUID() + '@example.test',
      );
      const other = await createTenant(
        admin,
        'Other ' + randomUUID(),
        'other-' + randomUUID() + '@example.test',
      );
      const context = new TenantContext(db);
      await context.run(
        tenant.id,
        undefined,
        async (m) => {
          const [platform] = await m.query(
            "SELECT * FROM applications WHERE tenant_id=$1 AND connector_type='platform'",
            [tenant.id],
          );
          assert.deepEqual(platform.provisioning_policy, {
            ...emptyPolicyConfiguration(),
            accountPolicies: [{ accountType: 'user', enabled: true }],
          });
          const [identity] = await m.query(
            'SELECT i.* FROM identities i JOIN accounts a ON a.tenant_id=i.tenant_id AND a.identity_id=i.id WHERE i.tenant_id=$1 AND a.application_id=$2 LIMIT 1',
            [tenant.id, platform.id],
          );
          const [app] = await m.query(
            "INSERT INTO applications(tenant_id,name,connector_type) VALUES($1,'External','scim') RETURNING *",
            [tenant.id],
          );
          assert.deepEqual(app.provisioning_policy, emptyPolicyConfiguration());
          for (const external of ['one', 'two'])
            await m.query(
              "INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,status) VALUES($1,$2,$3,$4,$4,'active')",
              [tenant.id, app.id, identity.id, external],
            );
          const config: PolicyConfiguration = {
            ...emptyPolicyConfiguration(),
            lifecyclePolicies: [
              {
                identityType: 'human',
                accountType: 'user',
                enabled: true,
                rules: [{ fromStatus: 'active', toStatus: 'inactive', action: 'disable' }],
              },
            ],
          };
          await m.query('UPDATE applications SET provisioning_policy=$2 WHERE id=$1', [
            app.id,
            JSON.stringify(config),
          ]);
          const resolver = compilePolicies(config);
          assert.equal(
            resolver.lifecycle('human', 'user', {
              fromStatus: 'active',
              toStatus: 'inactive',
              action: 'disable',
            })?.enabled,
            true,
          );
          await m.query("UPDATE identities SET status='inactive' WHERE id=$1", [identity.id]);
          const operations = await m.query(
            "SELECT * FROM provisioning_operations WHERE tenant_id=$1 AND identity_id=$2 AND origin->>'type'='lifecycle'",
            [tenant.id, identity.id],
          );
          assert.equal(
            operations.filter((o: any) => o.application_id === app.id && o.action === 'disable')
              .length,
            2,
          );
          assert.equal(
            operations.filter(
              (o: any) => o.application_id === platform.id && o.action === 'disable',
            ).length,
            1,
          );
          assert.equal(new Set(operations.map((o: any) => o.payload.accountId)).size, 3);
          await m.query('UPDATE applications SET provisioning_policy=$2 WHERE id=$1', [
            app.id,
            JSON.stringify(emptyPolicyConfiguration()),
          ]);
          await m.query("UPDATE identities SET status='active' WHERE id=$1", [identity.id]);
          assert.equal(
            (
              await m.query(
                "SELECT id FROM provisioning_operations WHERE application_id=$1 AND action='enable'",
                [app.id],
              )
            ).length,
            0,
          );
          assert.equal(
            (
              await m.query(
                "SELECT id FROM provisioning_operations WHERE application_id=$1 AND action='enable'",
                [platform.id],
              )
            ).length,
            1,
          );
          await m.query('SAVEPOINT invalid');
          await assert.rejects(
            m.query("UPDATE applications SET provisioning_policy='{}' WHERE id=$1", [app.id]),
            /canonical_policy/,
          );
          await m.query('ROLLBACK TO SAVEPOINT invalid');
          await m.query('SAVEPOINT protected');
          await assert.rejects(
            m.query('UPDATE applications SET provisioning_policy=$2 WHERE id=$1', [
              platform.id,
              JSON.stringify(emptyPolicyConfiguration()),
            ]),
            /cannot be removed or reconfigured/,
          );
          await m.query('ROLLBACK TO SAVEPOINT protected');
          assert.equal(
            (await m.query('SELECT id FROM provisioning_operations WHERE tenant_id=$1', [other.id]))
              .length,
            0,
          );
        },
        'test:canonical',
      );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
