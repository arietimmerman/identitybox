import { GUARDS_METADATA } from '@nestjs/common/constants';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { TenantAdminGuard } from '../../src/modules/authentication/tenant-admin.guard';
import { identityHandlers } from '../../src/modules/identities/identities.operations';
import { PlatformPermissionBody } from '../../src/modules/internal-access/internal-access.dto';
import { InternalAccessController } from '../../src/modules/internal-access/internal-access.operations';
import {
  resourceType,
  validatePermissionScope,
} from '../../src/modules/internal-access/internal-access.policy';
import { InternalAccess } from '../../src/modules/internal-access/internal-access.service';
import { RolesController } from '../../src/modules/roles/roles.operations';
import { TenantContext } from '../../src/platform/database/tenant-context';

test('platform permissions reject malformed scopes and unknown resources', () => {
  const valid: PlatformPermissionBody = {
    name: 'Scoped permission',
    resource: 'applications',
    scope: 'tenant',
  };
  validatePermissionScope(valid);
  validatePermissionScope({ ...valid, scope: 'object', objectId: randomUUID() });
  validatePermissionScope({ ...valid, scope: 'tag', tagId: randomUUID() });
  for (const body of [
    { ...valid, scope: 'object' },
    { ...valid, scope: 'tag' },
    { ...valid, objectId: randomUUID() },
    { ...valid, tagId: randomUUID() },
    { ...valid, scope: 'tag', tagId: randomUUID(), objectId: randomUUID() },
    { ...valid, resource: 'users' },
  ])
    assert.throws(() => validatePermissionScope(body as PlatformPermissionBody));
  assert.throws(() => resourceType('applications; DROP TABLE users'));
});

test('privileged configuration and legacy rich object routes require administrator authorization', () => {
  assert.ok(identityHandlers.every((h) => h.contract.permission === 'tenant-admin'));
  for (const controller of [InternalAccessController, RolesController]) {
    assert.ok(Reflect.getMetadata(GUARDS_METADATA, controller).includes(TenantAdminGuard));
  }
});

test(
  'platform object and tag scoped reads enforce isolation, revocation and audit attribution',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const { createTenant } = await import('../../src/modules/tenants/tenant-create');
    const { createConnector } = await import(
      '../../src/modules/applications/connectors/connectors.registry'
    );
    const admin = await adminSource().initialize();
    const db = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const tenant = await createTenant(
        admin,
        `Scoped platform ${randomUUID()}`,
        `owner-${randomUUID()}@example.test`,
      );
      const other = await createTenant(
        admin,
        `Scoped other ${randomUUID()}`,
        `other-${randomUUID()}@example.test`,
      );
      const [owner] = await admin.query('SELECT * FROM users WHERE tenant_id=$1', [tenant.id]);
      const context = new TenantContext(db);
      const service = new InternalAccess(context);
      const controller = new InternalAccessController(service);
      const change = (sql: string, params: unknown[] = []) =>
        service.change(tenant.id, owner.id, sql, params);
      const connector = createConnector(
        'platform',
        {},
        {
          tenant: tenant.id,
          actor: owner.id,
          secret: '',
          database: (work) => service.run(tenant.id, owner.id, work),
        },
      );
      const [person] = await change(
        "INSERT INTO identities(tenant_id,display_name,email) VALUES($1,'Reader',$2) RETURNING id",
        [`${randomUUID()}@example.test`],
      );
      const [identity] = await service.run(tenant.id, owner.id, (m) =>
        m.query('SELECT * FROM identities WHERE id=$1', [person.id]),
      );
      const account = await connector.provision({
        action: 'create',
        externalId: null,
        attributes: { platformIdentityId: person.id, platformEmail: identity.email },
      });
      const user = String(account!.id);
      const [first] = await change(
        "INSERT INTO applications(tenant_id,name) VALUES($1,'Alpha') RETURNING id",
      );
      const [second] = await change(
        "INSERT INTO applications(tenant_id,name) VALUES($1,'Beta') RETURNING id",
      );
      const [foreign] = await admin.query('SELECT id FROM applications WHERE tenant_id=$1', [
        other.id,
      ]);
      const list = () => service.read(tenant.id, user, 'applications');
      assert.equal((await list()).total, 0);
      assert.equal((await service.read(tenant.id, owner.id, 'applications')).total, 3);
      const permission = await controller.permission(tenant.id, { userId: owner.id } as any, {
        name: 'Read Alpha',
        resource: 'applications',
        scope: 'object',
        objectId: first.id,
      });
      await connector.provision({
        action: 'assign',
        externalId: user,
        attributes: {},
        entitlementId: permission.external_id,
      });
      assert.deepEqual(
        (await list()).items.map((o: { id: string }) => o.id),
        [first.id],
      );
      assert.deepEqual(Object.keys((await list()).items[0]).sort(), [
        'description',
        'id',
        'name',
        'status',
      ]);
      assert.equal((await service.read(tenant.id, user, 'applications', 'Beta')).total, 0);
      await assert.rejects(service.read(tenant.id, user, 'applications', '', 0, foreign.id));
      await assert.rejects(
        controller.permission(tenant.id, { userId: owner.id } as any, {
          name: 'Foreign object',
          resource: 'applications',
          scope: 'object',
          objectId: foreign.id,
        }),
      );
      await connector.provision({
        action: 'unassign',
        externalId: user,
        attributes: {},
        entitlementId: permission.external_id,
      });
      assert.equal((await list()).total, 0);
      const [tag] = await change(
        "INSERT INTO object_tags(tenant_id,name) VALUES($1,'Finance') RETURNING id",
      );
      const tagged = await controller.permission(tenant.id, { userId: owner.id } as any, {
        name: 'Read Finance',
        resource: 'applications',
        scope: 'tag',
        tagId: tag.id,
      });
      await connector.provision({
        action: 'assign',
        externalId: user,
        attributes: {},
        entitlementId: tagged.external_id,
      });
      await change(
        "INSERT INTO object_tag_assignments(tenant_id,resource,object_id,tag_id) VALUES($1,'applications',$2,$3)",
        [second.id, tag.id],
      );
      assert.deepEqual(
        (await list()).items.map((o: { id: string }) => o.id),
        [second.id],
      );
      await change('DELETE FROM object_tag_assignments WHERE tenant_id=$1 AND tag_id=$2', [tag.id]);
      assert.equal((await list()).total, 0);
      assert.equal((await service.read(tenant.id, user, 'identities')).total, 0);
      await assert.rejects(
        change('DELETE FROM object_tags WHERE tenant_id=$1 AND id=$2', [tag.id]),
      );
      const configuration = await controller.configuration(
        tenant.id,
        { userId: owner.id } as any,
        'Finance',
        '0',
        '0',
      );
      assert.equal(configuration.tags.length, 1);
      assert.equal(configuration.tagTotal, 1);
      assert.equal(configuration.assignmentTotal, 0);
      await assert.rejects(
        service.run(tenant.id, owner.id, (m) =>
          m.query(
            'INSERT INTO platform_memberships(tenant_id,user_id,permission_id) VALUES($1,$2,$3)',
            [tenant.id, randomUUID(), permission.id],
          ),
        ),
      );
      const [audit] = await admin.query(
        "SELECT actor FROM audit_events WHERE entity_type='platform_memberships' AND after_data->>'user_id'=$1 ORDER BY sequence LIMIT 1",
        [user],
      );
      assert.equal(audit.actor, owner.id);
      assert.equal(
        (
          await service.run(tenant.id, owner.id, (m) =>
            m.query('SELECT * FROM platform_permissions WHERE tenant_id=$1', [other.id]),
          )
        ).length,
        0,
      );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
