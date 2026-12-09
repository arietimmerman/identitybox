import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { AccessRequestConfiguration } from '../../src/modules/access-requests/access-request-configuration.service';
import { TenantContext } from '../../src/platform/database/tenant-context';

function fixture() {
  const tenant = randomUUID(),
    workflow = randomUUID(),
    first = randomUUID(),
    unseen = randomUUID();
  const bindings = new Map<string, string>([
    [first, workflow],
    [unseen, workflow],
  ]);
  let writes = 0;
  const manager = {
    existsBy: async () => true,
    delete: async (_: unknown, criteria: { targetRoleId?: string }) => {
      assert.ok(criteria.targetRoleId, 'a page save must never delete the entire tenant catalog');
      writes++;
      bindings.delete(criteria.targetRoleId);
    },
    query: async (_: string, args: string[]) => {
      writes++;
      bindings.set(args[2], args[3]);
    },
  };
  const context = {
    run: async (_tenant: string, _request: string, work: (m: unknown) => unknown) => work(manager),
  };
  return {
    tenant,
    workflow,
    first,
    unseen,
    bindings,
    writes: () => writes,
    service: new AccessRequestConfiguration(context as unknown as TenantContext),
  };
}

test('page saves preserve assignments outside the submitted selection', async () => {
  const f = fixture();
  await f.service.bindingsSave(f.tenant, 'test', {
    bindings: [{ targetType: 'role', targetId: f.first, workflowId: null }],
  });
  assert.equal(f.bindings.has(f.first), false);
  assert.equal(f.bindings.get(f.unseen), f.workflow);
  const replacement = randomUUID();
  await f.service.bindingsSave(f.tenant, 'test', {
    bindings: [{ targetType: 'role', targetId: f.first, workflowId: replacement }],
  });
  assert.equal(f.bindings.get(f.first), replacement);
  assert.equal(f.bindings.get(f.unseen), f.workflow);
});

test('invalid bulk updates are rejected before any assignments are changed', async () => {
  const f = fixture();
  const binding = { targetType: 'role' as const, targetId: f.first, workflowId: f.workflow };
  for (const bindings of [
    [],
    [binding, binding],
    Array.from({ length: 101 }, () => ({ ...binding, targetId: randomUUID() })),
    [binding, { ...binding, targetId: 'invalid' }],
  ]) {
    await assert.rejects(f.service.bindingsSave(f.tenant, 'test', { bindings }));
  }
  assert.equal(f.writes(), 0);
});

test('invalid filters and cursors are rejected before querying the database', async () => {
  const service = new AccessRequestConfiguration({
    run: () => {
      throw new Error('Database must not be called');
    },
  } as unknown as TenantContext);
  const queries: Record<string, string>[] = [
    { type: 'unexpected' },
    { targetId: 'invalid' },
    { availability: 'unexpected' },
    { search: 'x'.repeat(201) },
    { cursor: 'not-json' },
    {
      cursor: Buffer.from(
        JSON.stringify({ name: 'a', id: randomUUID(), signature: 'different filters' }),
      ).toString('base64url'),
    },
  ];
  for (const query of queries)
    await assert.rejects(service.bindingsPage(randomUUID(), 'test', query), /Invalid catalog/);
});

test(
  'database paging handles duplicate names, filters and tenant isolation',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { DataSource } = await import('typeorm');
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const { Role } = await import('../../src/modules/roles/role.entity');
    const { Application } = await import('../../src/modules/applications/application.entity');
    const { Authorization } = await import('../../src/modules/applications/entitlement.entities');
    const { AccessWorkflow, AccessWorkflowBinding } = await import(
      '../../src/modules/access-requests/access-request.entities'
    );
    const admin = await adminSource().initialize(),
      app = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Catalog ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Other ${randomUUID()}`,
      ]);
      const context = new TenantContext(app),
        service = new AccessRequestConfiguration(context);
      const data = await context.run(
        tenant.id,
        'catalog-test',
        async (m) => {
          const workflow = await m.save(
            AccessWorkflow,
            m.create(AccessWorkflow, {
              tenantId: tenant.id,
              name: 'Review',
              steps: [],
              active: true,
            }),
          );
          const inactive = await m.save(
            AccessWorkflow,
            m.create(AccessWorkflow, {
              tenantId: tenant.id,
              name: 'Paused',
              steps: [],
              active: false,
            }),
          );
          const applications = await m.save(
            Application,
            ['Finance', 'HR'].map((name) => m.create(Application, { tenantId: tenant.id, name })),
          );
          const roles = await m.save(
            Role,
            Array.from({ length: 111 }, (_, index) =>
              m.create(Role, {
                tenantId: tenant.id,
                name: `Role ${String(index).padStart(3, '0')}`,
              }),
            ),
          );
          await m.save(
            Authorization,
            Array.from({ length: 111 }, (_, index) =>
              m.create(Authorization, {
                tenantId: tenant.id,
                name: index === 110 ? '100%_literal' : 'Shared name',
                applicationId: applications[index % 2].id,
                externalId: String(index),
                kind: 'permission',
              }),
            ),
          );
          await m.save(
            AccessWorkflowBinding,
            m.create(AccessWorkflowBinding, {
              tenantId: tenant.id,
              targetRoleId: roles[110].id,
              workflowId: inactive.id,
            }),
          );
          return { roles, workflow };
        },
        'test',
      );
      const ids: string[] = [];
      let cursor = '';
      do {
        const page = await service.bindingsPage(tenant.id, 'test', {
          type: 'authorization',
          cursor,
        });
        assert.ok(page.items.length <= 50);
        ids.push(...page.items.map((item: { id: string }) => item.id));
        cursor = page.nextCursor ?? '';
      } while (cursor);
      assert.equal(ids.length, 111);
      assert.equal(new Set(ids).size, 111);
      const literal = await service.bindingsPage(tenant.id, 'test', { search: '100%_' });
      assert.deepEqual(
        literal.items.map((item: { name: string }) => item.name),
        ['100%_literal'],
      );
      const filtered = await service.bindingsPage(tenant.id, 'test', { application: 'fin' });
      assert.equal(filtered.items.length, 50);
      assert.ok(
        filtered.items.every((item: { application: string }) => item.application === 'Finance'),
      );
      assert.equal((await service.bindingsPage(other.id, 'test', {})).items.length, 0);
      assert.equal(
        (
          await service.bindingsPage(tenant.id, 'test', {
            type: 'role',
            availability: 'inactive-workflow',
          })
        ).items.length,
        1,
      );
      const bind = (index: number, workflowId: string | null) => ({
        targetType: 'role' as const,
        targetId: data.roles[index].id,
        workflowId,
      });
      await service.bindingsSave(tenant.id, 'test', {
        bindings: [bind(0, data.workflow.id), bind(100, data.workflow.id)],
      });
      await service.bindingsSave(tenant.id, 'test', { bindings: [bind(0, null)] });
      const requestable = await service.bindingsPage(tenant.id, 'test', {
        type: 'role',
        availability: 'requestable',
      });
      assert.deepEqual(
        requestable.items.map((item: { id: string }) => item.id),
        [data.roles[100].id],
      );
      await assert.rejects(
        service.bindingsSave(other.id, 'test', { bindings: [bind(100, data.workflow.id)] }),
      );
    } finally {
      await app.destroy();
      await admin.destroy();
    }
  },
);

test('detail binding lookup queries the exact tenant target including inactive access', async () => {
  const tenant = randomUUID(),
    targetId = randomUUID();
  const context = {
    run: async (_t: string, _r: string, work: (m: unknown) => unknown) =>
      work({
        query: async (sql: string, args: unknown[]) => {
          assert.match(sql, /t.tenant_id=\$1/);
          assert.match(sql, /t.id=\$2::uuid/);
          assert.doesNotMatch(sql, /t.status='active'/);
          assert.deepEqual(args, [tenant, targetId]);
          return [{ id: targetId, workflowId: null }];
        },
      }),
  };
  const service = new AccessRequestConfiguration(context as unknown as TenantContext);
  for (const type of ['role', 'authorization'])
    for (const action of ['grant', 'remove']) {
      const page = await service.bindingsPage(tenant, 'actor', { type, targetId, action });
      assert.equal(page.items[0].id, targetId);
    }
});
