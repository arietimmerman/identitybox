import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { IdentityRelationships1790000007000 } from '../../src/platform/database/migrations/1790000007000-identity-relationships';

test(
  'relationship upgrade clears incompatible links and source defaults without inventing managers',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource } = await import('../../src/platform/database/data-source');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const q = admin.createQueryRunner();
    await q.connect();
    await q.startTransaction();
    try {
      // History records one actor per tenant transaction; fixture setup shares this migration transaction.
      await q.query(
        "SELECT set_config('app.actor','system:migration:identity-relationships',true)",
      );
      await q.query(`DROP TRIGGER identities_validate_relationships ON identities;
      DROP TRIGGER identity_types_validate_relationships ON identity_types;
      DROP FUNCTION validate_identity_relationships(); DROP FUNCTION validate_identity_type_relationships();`);
      const [tenant] = await q.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Relationship upgrade ${randomUUID()}`,
      ]);
      await q.query(
        "UPDATE identity_types SET require_owner=true WHERE tenant_id=$1 AND key='human'",
        [tenant.id],
      );
      await q.query(
        "INSERT INTO identity_types(tenant_id,key,display_name,category) VALUES($1,'robot','Robot','workload')",
        [tenant.id],
      );
      const [person] = await q.query(
        "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Human') RETURNING id",
        [tenant.id],
      );
      const [owner] = await q.query(
        "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Owner') RETURNING id",
        [tenant.id],
      );
      const [robot] = await q.query(
        "INSERT INTO identities(tenant_id,display_name,kind,manager_id,owner_identity_id) VALUES($1,'Robot','robot',$2,$2) RETURNING id",
        [tenant.id, owner.id],
      );
      await q.query(
        'UPDATE identities SET manager_id=$3,owner_identity_id=$4 WHERE tenant_id=$1 AND id=$2',
        [tenant.id, person.id, robot.id, owner.id],
      );
      const source = {
        identityType: 'human',
        displayNamePath: ['name'],
        emailPath: ['email'],
        ownerIdentityId: owner.id,
      };
      const [app] = await q.query(
        `INSERT INTO applications(tenant_id,name,connector_type,connector_config,authoritative_source)
      VALUES($1,'HR','csv',$2,$3) RETURNING id`,
        [
          tenant.id,
          {
            objectTypes: {
              accounts: [{ key: 'user', label: 'Users', identitySource: source }],
              entitlements: [{ key: 'group', label: 'Groups' }],
            },
          },
          source,
        ],
      );
      await new IdentityRelationships1790000007000().up(q);
      const rows = await q.query(
        'SELECT id,manager_id,owner_identity_id FROM identities WHERE tenant_id=$1',
        [tenant.id],
      );
      assert.equal(rows.find((r: any) => r.id === person.id).manager_id, null);
      assert.equal(rows.find((r: any) => r.id === person.id).owner_identity_id, null);
      assert.equal(rows.find((r: any) => r.id === robot.id).manager_id, null);
      assert.equal(rows.find((r: any) => r.id === robot.id).owner_identity_id, owner.id);
      const [saved] = await q.query(
        'SELECT authoritative_source,connector_config FROM applications WHERE id=$1',
        [app.id],
      );
      assert.equal(saved.authoritative_source.ownerIdentityId, undefined);
      assert.equal(
        saved.connector_config.objectTypes.accounts[0].identitySource.ownerIdentityId,
        undefined,
      );
      assert.deepEqual(saved.connector_config.objectTypes.entitlements, [
        { key: 'group', label: 'Groups' },
      ]);
      const [audit] = await q.query(
        "SELECT count(*)::int AS count FROM audit_events WHERE tenant_id=$1 AND actor='system:migration:identity-relationships' AND entity_id=$2 AND operation='UPDATE' AND before_data->>'owner_identity_id' IS NOT NULL AND after_data->>'owner_identity_id' IS NULL",
        [tenant.id, person.id],
      );
      assert.ok(audit.count > 0);
    } finally {
      await q.rollbackTransaction();
      await q.release();
      await admin.destroy();
    }
  },
);
