import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { DataSource } from 'typeorm';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { desiredAuthorizations } from '../../src/modules/provisioning/access-fulfillment';
import { queueApplicationReconciliation } from '../../src/modules/provisioning/queue-application-reconciliation';

test(
  'account routing respects role overrides, entitlement settings and defaults independently',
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
        `Pairs ${randomUUID()}`,
      ]);
      const context = new TenantContext(db);
      await context.run(
        tenant.id,
        randomUUID(),
        async (m) => {
          const [identity] = await m.query(
            "INSERT INTO identities(tenant_id,display_name,kind) VALUES($1,'Subject','human') RETURNING id",
            [tenant.id],
          );
          const [app] = await m.query(
            "INSERT INTO applications(tenant_id,name,connector_type,provisioning_policy) VALUES($1,'Target','scim',$2) RETURNING id",
            [
              tenant.id,
              JSON.stringify({
                defaultAccountType: 'admin',
                accountPolicies: [
                  { accountType: 'user', enabled: true },
                  { accountType: 'admin', enabled: true },
                ],
                lifecyclePolicies: [
                  {
                    identityType: 'human',
                    accountType: 'user',
                    enabled: true,
                    rules: [{ toStatus: 'inactive', action: 'disable' }],
                  },
                  {
                    identityType: 'human',
                    accountType: 'admin',
                    enabled: true,
                    rules: [{ toStatus: 'inactive', action: 'delete' }],
                  },
                ],
                attributeSyncPolicies: [],
              }),
            ],
          );
          const [specific] = await m.query(
            "INSERT INTO authorizations(tenant_id,application_id,external_id,name,kind,provisioning_account_type) VALUES($1,$2,'specific','Specific','group','user') RETURNING id",
            [tenant.id, app.id],
          );
          const [fallback] = await m.query(
            "INSERT INTO authorizations(tenant_id,application_id,external_id,name,kind) VALUES($1,$2,'fallback','Fallback','group') RETURNING id",
            [tenant.id, app.id],
          );
          const [role] = await m.query(
            "INSERT INTO roles(tenant_id,name) VALUES($1,'Admin role') RETURNING id",
            [tenant.id],
          );
          await m.query(
            "INSERT INTO role_authorizations(tenant_id,role_id,authorization_id,account_type) VALUES($1,$2,$3,'admin')",
            [tenant.id, role.id, specific.id],
          );
          await m.query(
            "INSERT INTO role_assignments(tenant_id,role_id,identity_id,source) VALUES($1,$2,$3,'test')",
            [tenant.id, role.id, identity.id],
          );
          await m.query(
            "INSERT INTO authorization_assignments(tenant_id,authorization_id,identity_id,source) VALUES($1,$2,$3,'test'),($1,$4,$3,'test')",
            [tenant.id, specific.id, identity.id, fallback.id],
          );
          assert.deepEqual(await desiredAuthorizations(m, tenant.id, identity.id, app.id, 'user'), [
            specific.id,
          ]);
          assert.deepEqual(
            new Set(await desiredAuthorizations(m, tenant.id, identity.id, app.id, 'admin')),
            new Set([specific.id, fallback.id]),
          );
          await m.query(
            "UPDATE role_assignments SET status='revoked' WHERE tenant_id=$1 AND role_id=$2",
            [tenant.id, role.id],
          );
          assert.deepEqual(await desiredAuthorizations(m, tenant.id, identity.id, app.id, 'user'), [
            specific.id,
          ]);
          assert.deepEqual(
            await desiredAuthorizations(m, tenant.id, identity.id, app.id, 'admin'),
            [fallback.id],
          );
          await queueApplicationReconciliation(m, tenant.id, app.id, {
            type: 'manual',
            sourceId: app.id,
            reason: 'Routing changed',
          });
          const queued = await m.query(
            'SELECT payload FROM provisioning_operations WHERE tenant_id=$1 AND application_id=$2',
            [tenant.id, app.id],
          );
          assert.deepEqual(
            new Set(queued.map((row: any) => row.payload.accountType)),
            new Set(['user', 'admin']),
          );
          await m.query(
            "INSERT INTO accounts(tenant_id,application_id,identity_id,account_type,external_id,username) VALUES($1,$2,$3,'user','regular','regular'),($1,$2,$3,'admin','admin','admin')",
            [tenant.id, app.id, identity.id],
          );
          await m.query("UPDATE identities SET status='inactive' WHERE tenant_id=$1 AND id=$2", [
            tenant.id,
            identity.id,
          ]);
          const lifecycle = await m.query(
            "SELECT action,payload FROM provisioning_operations WHERE tenant_id=$1 AND origin->>'type'='lifecycle'",
            [tenant.id],
          );
          assert.deepEqual(
            new Set(lifecycle.map((row: any) => `${row.payload.accountType}:${row.action}`)),
            new Set(['user:disable', 'admin:delete']),
          );
        },
        'policy-pair-test',
      );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
