import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { ApplicationsController } from '../../src/modules/applications/applications.operations';
import { Applications } from '../../src/modules/applications/applications.service';
import { AuthRequest } from '../../src/modules/authentication/auth.context';
import { BulkTagsBody, NameBody } from '../../src/modules/internal-access/internal-access.dto';
import { InternalAccessController } from '../../src/modules/internal-access/internal-access.operations';
import { InternalAccess } from '../../src/modules/internal-access/internal-access.service';
import { TenantContext } from '../../src/platform/database/tenant-context';

test('bulk tagging validates explicit bounded selections and normalized tag names', async () => {
  const valid = {
    resource: 'accounts',
    objectIds: [randomUUID()],
    tagId: randomUUID(),
    operation: 'add',
  };
  assert.equal((await validate(plainToInstance(BulkTagsBody, valid))).length, 0);
  for (const patch of [
    { objectIds: [] },
    { objectIds: [valid.objectIds[0], valid.objectIds[0]] },
    { objectIds: Array.from({ length: 101 }, () => randomUUID()) },
    { objectIds: ['invalid'] },
    { objectIds: valid.objectIds[0] },
    { resource: 'users' },
    { operation: 'replace' },
    { tagId: 'invalid' },
  ])
    assert.ok((await validate(plainToInstance(BulkTagsBody, { ...valid, ...patch }))).length);
  const tag = plainToInstance(NameBody, { name: '  region:emea  ' });
  assert.equal(tag.name, 'region:emea');
  assert.equal((await validate(tag)).length, 0);
  assert.ok((await validate(plainToInstance(NameBody, { name: '   ' }))).length);
});

test(
  'bulk tags are atomic, idempotent, tenant scoped and audited, including accounts',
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
    const admin = await adminSource().initialize();
    const db = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const tenant = await createTenant(
        admin,
        `Tags ${randomUUID()}`,
        `tags-${randomUUID()}@example.test`,
      );
      const other = await createTenant(
        admin,
        `Other tags ${randomUUID()}`,
        `tags-${randomUUID()}@example.test`,
      );
      const [owner] = await admin.query('SELECT id FROM users WHERE tenant_id=$1', [tenant.id]);
      const service = new InternalAccess(new TenantContext(db));
      const controller = new InternalAccessController(service);
      const req = { userId: owner.id } as AuthRequest;
      const applications = new ApplicationsController(
        {
          run: service.run.bind(service),
        } as Applications,
        {} as any,
      );
      await service.run(tenant.id, owner.id, (m) =>
        m.query(
          "INSERT INTO applications(tenant_id,name) SELECT $1,'Paged ' || n FROM generate_series(1,30) AS n",
          [tenant.id],
        ),
      );
      const page = await applications.list(tenant.id, req, '0', 'Paged');
      assert.ok(!Array.isArray(page));
      if (!Array.isArray(page)) {
        assert.equal(page.items.length, 24);
        assert.equal(page.total, 30);
      }
      const nextPage = await applications.list(tenant.id, req, '24', 'Paged');
      if (!Array.isArray(nextPage)) assert.equal(nextPage.items.length, 6);
      const [first] = await service.change(
        tenant.id,
        owner.id,
        "INSERT INTO applications(tenant_id,name) VALUES($1,'First') RETURNING id",
        [],
      );
      const [second] = await service.change(
        tenant.id,
        owner.id,
        "INSERT INTO applications(tenant_id,name) VALUES($1,'Second') RETURNING id",
        [],
      );
      const [tag] = await controller.tag(tenant.id, req, { name: 'region:emea' });
      const [retained] = await controller.tag(tenant.id, req, { name: 'team:finance' });
      const body: BulkTagsBody = {
        resource: 'applications',
        objectIds: [first.id, second.id],
        tagId: tag.id,
        operation: 'add',
      };
      assert.deepEqual(await controller.bulkTags(tenant.id, req, body), {
        changed: 2,
        selected: 2,
      });
      assert.deepEqual(await controller.bulkTags(tenant.id, req, body), {
        changed: 0,
        selected: 2,
      });
      await controller.bulkTags(tenant.id, req, { ...body, tagId: retained.id });
      await assert.rejects(
        controller.bulkTags(tenant.id, req, {
          ...body,
          objectIds: [first.id, randomUUID()],
          operation: 'remove',
        }),
      );
      await assert.rejects(controller.bulkTags(other.id, req, body));
      await assert.rejects(controller.bulkTags(tenant.id, req, { ...body, tagId: randomUUID() }));
      assert.deepEqual(
        await controller.bulkTags(tenant.id, req, { ...body, operation: 'remove' }),
        { changed: 2, selected: 2 },
      );
      assert.deepEqual(
        await controller.bulkTags(tenant.id, req, { ...body, operation: 'remove' }),
        { changed: 0, selected: 2 },
      );
      const options = await controller.tagOptions(
        tenant.id,
        req,
        'team',
        '0',
        'applications',
        first.id,
      );
      assert.equal(options.assigned.length, 1);
      assert.equal(options.assigned[0].id, retained.id);
      assert.equal(options.items[0].usage, 2);
      const [account] = await service.change(
        tenant.id,
        owner.id,
        "INSERT INTO accounts(tenant_id,application_id,external_id,username) VALUES($1,$2,'tag-test','tag-test') RETURNING id",
        [first.id],
      );
      assert.deepEqual(
        await controller.bulkTags(tenant.id, req, {
          ...body,
          resource: 'accounts',
          objectIds: [account.id],
        }),
        { changed: 1, selected: 1 },
      );
      assert.equal(
        (await controller.tagOptions(tenant.id, req, '', '0', 'accounts', account.id)).assigned[0]
          .id,
        tag.id,
      );
      const permission = await controller.permission(tenant.id, req, {
        name: 'Read tagged accounts',
        resource: 'accounts',
        scope: 'tag',
        tagId: tag.id,
      });
      assert.ok(permission.id);
      const tagOptions = await controller.tagOptions(tenant.id, req, 'region', '0', 'accounts');
      assert.equal(tagOptions.items[0].permissions[0].name, 'Read tagged accounts');
      const audits = await admin.query(
        "SELECT actor FROM audit_events WHERE tenant_id=$1 AND entity_type='object_tag_assignments'",
        [tenant.id],
      );
      assert.ok(audits.length >= 7);
      assert.ok(audits.every((row: { actor: string }) => row.actor === owner.id));
      await service.change(
        tenant.id,
        owner.id,
        'DELETE FROM accounts WHERE tenant_id=$1 AND id=$2 RETURNING id',
        [account.id],
      );
      assert.equal(
        (await controller.tagOptions(tenant.id, req, '', '0', 'accounts', account.id)).assigned
          .length,
        0,
      );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
