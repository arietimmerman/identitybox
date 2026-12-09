import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { TenantContext } from '../../src/platform/database/tenant-context';

test(
  'governance targets enforce type, tenant and retention through database foreign keys',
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
        `Integrity ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Integrity ${randomUUID()}`,
      ]);
      const [identity] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Subject') RETURNING id",
        [tenant.id],
      );
      const [app] = await admin.query(
        "INSERT INTO applications(tenant_id,name) VALUES($1,'Application') RETURNING id",
        [tenant.id],
      );
      const [user] = await admin.query(
        'INSERT INTO users(tenant_id,email) VALUES($1,$2) RETURNING id',
        [tenant.id, `${randomUUID()}@example.test`],
      );
      const [workflow] = await admin.query(
        "INSERT INTO access_workflows(tenant_id,name,steps) VALUES($1,'Review','[]') RETURNING id",
        [tenant.id],
      );
      const [request] = await admin.query(
        'INSERT INTO access_requests(tenant_id,requester_identity_id) VALUES($1,$2) RETURNING id',
        [tenant.id, identity.id],
      );
      const [campaign] = await admin.query(
        `INSERT INTO certification_campaigns(tenant_id,name,application_id,identity_type,reviewer_mode,due_at,created_by)
      VALUES($1,'Review',$2,'human','manager',now()+interval '1 day',$3) RETURNING id`,
        [tenant.id, app.id, user.id],
      );
      const [foreignRole] = await admin.query(
        "INSERT INTO roles(tenant_id,name) VALUES($1,'Foreign role') RETURNING id",
        [other.id],
      );
      const context = new TenantContext(db);
      for (const table of [
        'access_workflow_bindings',
        'access_request_items',
        'certification_items',
      ]) {
        for (const kind of ['role', 'authorization']) {
          const parent = kind === 'role' ? 'roles' : 'authorizations';
          const [target] =
            kind === 'role'
              ? await admin.query('INSERT INTO roles(tenant_id,name) VALUES($1,$2) RETURNING id', [
                  tenant.id,
                  randomUUID(),
                ])
              : await admin.query(
                  "INSERT INTO authorizations(tenant_id,application_id,name,kind,external_id) VALUES($1,$2,'Read','group',$3) RETURNING id",
                  [tenant.id, app.id, randomUUID()],
                );
          const insert = (type: string, id: string) => {
            const common = [tenant.id, type, id];
            if (table === 'access_workflow_bindings')
              return admin.query(
                `INSERT INTO ${table}(tenant_id,target_role_id,target_authorization_id,workflow_id) VALUES($1,CASE WHEN $2='role' THEN $3::uuid END,CASE WHEN $2='authorization' THEN $3::uuid END,$4) RETURNING *`,
                [...common, workflow.id],
              );
            if (table === 'access_request_items')
              return admin.query(
                `INSERT INTO ${table}(tenant_id,target_role_id,target_authorization_id,request_id,identity_id,workflow_id,workflow_steps) VALUES($1,CASE WHEN $2='role' THEN $3::uuid END,CASE WHEN $2='authorization' THEN $3::uuid END,$4,$5,$6,'[]') RETURNING *`,
                [...common, request.id, identity.id, workflow.id],
              );
            return admin.query(
              `INSERT INTO ${table}(tenant_id,target_role_id,target_authorization_id,campaign_id,identity_id,assignment_id,snapshot) VALUES($1,CASE WHEN $2='role' THEN $3::uuid END,CASE WHEN $2='authorization' THEN $3::uuid END,$4,$5,$6,'{}') RETURNING *`,
              [...common, campaign.id, identity.id, randomUUID()],
            );
          };
          const fkError = (e: any) => e.driverError?.code === '23503';
          await assert.rejects(insert(kind, randomUUID()), fkError, `${table}: dangling target`);
          await assert.rejects(
            insert('role', foreignRole.id),
            fkError,
            `${table}: privileged cross-tenant write`,
          );
          await assert.rejects(
            insert(kind === 'role' ? 'authorization' : 'role', target.id),
            fkError,
            `${table}: wrong target type`,
          );
          const [row] = await insert(kind, target.id);
          assert.equal(row.target_role_id, kind === 'role' ? target.id : null);
          assert.equal(row.target_authorization_id, kind === 'authorization' ? target.id : null);
          await assert.rejects(
            admin.query(`DELETE FROM ${parent} WHERE tenant_id=$1 AND id=$2`, [
              tenant.id,
              target.id,
            ]),
            fkError,
          );
          // Archiving remains available; history does not force catalog items to stay active.
          await admin.query(`UPDATE ${parent} SET status='archived' WHERE tenant_id=$1 AND id=$2`, [
            tenant.id,
            target.id,
          ]);
          const hidden = await context.run(other.id, 'integrity-test', (m) =>
            m.query(`SELECT id FROM ${table} WHERE id=$1`, [row.id]),
          );
          assert.equal(hidden.length, 0);
          const [audit] = await admin.query(
            "SELECT after_data FROM audit_events WHERE entity_id=$1 AND operation='INSERT'",
            [row.id],
          );
          assert.equal(
            audit.after_data.target_role_id ?? audit.after_data.target_authorization_id,
            target.id,
          );
        }
      }
      const [role] = await admin.query(
        "INSERT INTO roles(tenant_id,name) VALUES($1,'Linked grant') RETURNING id",
        [tenant.id],
      );
      const [recipient] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Other recipient') RETURNING id",
        [tenant.id],
      );
      const [item] = await admin.query(
        "INSERT INTO access_request_items(tenant_id,request_id,identity_id,target_role_id,workflow_id,workflow_steps) VALUES($1,$2,$3,$4,$5,'[]') RETURNING id",
        [tenant.id, request.id, identity.id, role.id, workflow.id],
      );
      const [grant] = await admin.query(
        "INSERT INTO role_assignments(tenant_id,identity_id,role_id,source) VALUES($1,$2,$3,'manual') RETURNING id",
        [tenant.id, identity.id, role.id],
      );
      const [mismatch] = await admin.query(
        "INSERT INTO role_assignments(tenant_id,identity_id,role_id,source) VALUES($1,$2,$3,'manual') RETURNING id",
        [tenant.id, recipient.id, role.id],
      );
      const link = (assignment: string) =>
        context.run(
          tenant.id,
          'integrity-link',
          (m) =>
            m.query(
              'INSERT INTO request_item_role_assignments(tenant_id,item_id,identity_id,target_role_id,assignment_id) VALUES($1,$2,$3,$4,$5) RETURNING id',
              [tenant.id, item.id, identity.id, role.id, assignment],
            ),
          'test:assignment-link',
        );
      await assert.rejects(link(mismatch.id), /foreign key/);
      const [linked] = await link(grant.id);
      assert.equal(
        (
          await context.run(other.id, 'integrity-link', (m) =>
            m.query('SELECT id FROM request_item_role_assignments WHERE id=$1', [linked.id]),
          )
        ).length,
        0,
      );
      const [history] = await admin.query(
        "SELECT actor FROM audit_events WHERE entity_id=$1 AND operation='INSERT'",
        [linked.id],
      );
      assert.equal(history.actor, 'test:assignment-link');
      await assert.rejects(
        context.run(tenant.id, 'integrity-link', (m) =>
          m.query('DELETE FROM request_item_role_assignments WHERE id=$1', [linked.id]),
        ),
        /permission denied/,
      );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
