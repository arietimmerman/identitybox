import { Workgroups } from '../../src/modules/workgroups/workgroups.service';
import { RolesController } from '../../src/modules/roles/roles.operations';
import { Identities } from '../../src/modules/identities/identities.service';
import { identityQuery } from '../../src/contracts/identities';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { TenantContext } from '../../src/platform/database/tenant-context';

test(
  'typed governance migration preserves source uniqueness, owner succession, nested eligibility and tenant isolation',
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
        `Types ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Other ${randomUUID()}`,
      ]);
      const [foreignOwner] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Foreign') RETURNING id",
        [other.id],
      );
      const context = new TenantContext(db);
      await context.run(
        tenant.id,
        randomUUID(),
        async (m) => {
          const reject = async (sql: string, args: unknown[]) => {
            await m.query('SAVEPOINT invalid_write');
            await assert.rejects(m.query(sql, args));
            await m.query('ROLLBACK TO SAVEPOINT invalid_write');
          };
          await m.query(
            "INSERT INTO identity_types(tenant_id,key,display_name,category,require_owner) VALUES($1,'workload','Workload','workload',true)",
            [tenant.id],
          );
          const [owner] = await m.query(
            "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Owner') RETURNING id",
            [tenant.id],
          );
          const [replacement] = await m.query(
            "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Replacement') RETURNING id",
            [tenant.id],
          );
          const [subject] = await m.query(
            "INSERT INTO identities(tenant_id,display_name,kind,owner_identity_id,source,source_account_type,external_id) VALUES($1,'Robot','workload',$2,'source','service','same') RETURNING id",
            [tenant.id, owner.id],
          );
          await m.query('UPDATE identities SET manager_id=$3 WHERE tenant_id=$1 AND id=$2', [
            tenant.id,
            replacement.id,
            owner.id,
          ]);
          await reject('UPDATE identities SET owner_identity_id=$3 WHERE tenant_id=$1 AND id=$2', [
            tenant.id,
            replacement.id,
            owner.id,
          ]);
          await reject('UPDATE identities SET manager_id=$3 WHERE tenant_id=$1 AND id=$2', [
            tenant.id,
            subject.id,
            owner.id,
          ]);
          await reject('UPDATE identities SET manager_id=$3 WHERE tenant_id=$1 AND id=$2', [
            tenant.id,
            replacement.id,
            subject.id,
          ]);
          await reject(
            "UPDATE identity_types SET require_owner=true WHERE tenant_id=$1 AND key='human'",
            [tenant.id],
          );
          await reject(
            "UPDATE identity_types SET category='workload' WHERE tenant_id=$1 AND key='human'",
            [tenant.id],
          );
          await reject("UPDATE identities SET kind='workload' WHERE tenant_id=$1 AND id=$2", [
            tenant.id,
            owner.id,
          ]);
          await m.query(
            "INSERT INTO identity_types(tenant_id,key,display_name,category) VALUES($1,'unmanaged','Unmanaged','other')",
            [tenant.id],
          );
          const [unowned] = await m.query(
            "INSERT INTO identities(tenant_id,display_name,kind) VALUES($1,'Unowned robot','unmanaged') RETURNING id",
            [tenant.id],
          );
          const directory = new Identities({
            run: (_tenant: string, _request: unknown, work: (manager: EntityManager) => unknown) =>
              work(m),
          } as any);
          const scopedContext = {
            run: (_tenant: string, _request: unknown, work: (manager: EntityManager) => unknown) =>
              work(m),
          } as any;
          const ownerOptions = new Workgroups(scopedContext);
          const activePeople = await ownerOptions.selectorOptions(
            tenant.id,
            'test:relationships',
            '',
            'identity',
            0,
            'person',
          );
          assert.deepEqual(
            new Set(activePeople.items.map((i: { id: string }) => i.id)),
            new Set([owner.id, replacement.id]),
          );
          const groupsOnly = await ownerOptions.selectorOptions(
            tenant.id,
            'test:relationships',
            '',
            'workgroup',
            0,
            'person',
          );
          assert.equal(groupsOnly.total, 0);
          const managerOptions = new RolesController({
            run: (_tenant: string, _actor: unknown, work: (manager: EntityManager) => unknown) =>
              work(m),
          } as any);
          const peopleExceptSelf = await managerOptions.identities(
            tenant.id,
            { userId: 'test:relationships' } as any,
            '',
            '0',
            undefined,
            'person',
            replacement.id,
          );
          assert.deepEqual(
            peopleExceptSelf.items.map((i) => i.id),
            [owner.id],
          );
          const missing = await directory.list(
            tenant.id,
            'test:relationships',
            identityQuery.parse({ ownership: 'missing' }),
          );
          assert.deepEqual(
            missing.items.map((i) => i.id),
            [unowned.id],
          );
          await m.query(
            "INSERT INTO identities(tenant_id,display_name,source,source_account_type,external_id) VALUES($1,'Person','source','user','same')",
            [tenant.id],
          );
          await reject(
            "INSERT INTO identities(tenant_id,display_name,source,source_account_type,external_id) VALUES($1,'Duplicate','source','service','same')",
            [tenant.id],
          );
          await reject('UPDATE identities SET owner_identity_id=$3 WHERE tenant_id=$1 AND id=$2', [
            tenant.id,
            subject.id,
            foreignOwner.id,
          ]);
          await m.query("UPDATE identities SET status='inactive' WHERE tenant_id=$1 AND id=$2", [
            tenant.id,
            owner.id,
          ]);
          const inactiveOwner = await directory.list(
            tenant.id,
            'test:relationships',
            identityQuery.parse({ ownership: 'inactive' }),
          );
          assert.deepEqual(
            inactiveOwner.items.map((i) => i.id),
            [subject.id],
          );
          assert.equal(
            (
              await m.query(
                "SELECT * FROM identity_ownership_tasks WHERE tenant_id=$1 AND identity_id=$2 AND status='pending'",
                [tenant.id, subject.id],
              )
            ).length,
            1,
          );
          assert.equal(
            (
              await m.query('SELECT status FROM identities WHERE tenant_id=$1 AND id=$2', [
                tenant.id,
                subject.id,
              ])
            )[0].status,
            'active',
          );
          await m.query('UPDATE identities SET owner_identity_id=$3 WHERE tenant_id=$1 AND id=$2', [
            tenant.id,
            subject.id,
            replacement.id,
          ]);
          assert.equal(
            (
              await m.query(
                'SELECT status FROM identity_ownership_tasks WHERE tenant_id=$1 AND identity_id=$2',
                [tenant.id, subject.id],
              )
            )[0].status,
            'resolved',
          );
          const [child] = await m.query(
            "INSERT INTO roles(tenant_id,name,eligible_identity_types) VALUES($1,'Workload access','[\"workload\"]') RETURNING id",
            [tenant.id],
          );
          const [parent] = await m.query(
            "INSERT INTO roles(tenant_id,name) VALUES($1,'Bundle') RETURNING id",
            [tenant.id],
          );
          await m.query(
            'INSERT INTO role_inclusions(tenant_id,role_id,included_role_id) VALUES($1,$2,$3)',
            [tenant.id, parent.id, child.id],
          );
          await reject(
            "INSERT INTO role_assignments(tenant_id,role_id,identity_id,source) VALUES($1,$2,$3,'test')",
            [tenant.id, parent.id, replacement.id],
          );
          await m.query(
            "INSERT INTO role_assignments(tenant_id,role_id,identity_id,source) VALUES($1,$2,$3,'test')",
            [tenant.id, parent.id, subject.id],
          );
          assert.equal(
            (await m.query('SELECT id FROM identities WHERE id=$1', [foreignOwner.id])).length,
            0,
          );
        },
        'test:types',
      );
      await context.run(
        other.id,
        randomUUID(),
        async (m: EntityManager) => {
          assert.equal(
            (
              await m.query('SELECT * FROM identity_ownership_tasks WHERE tenant_id=$1', [
                tenant.id,
              ])
            ).length,
            0,
          );
        },
        'test:rls',
      );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
