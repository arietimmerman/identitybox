import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import 'reflect-metadata';
import { DataSource, EntityManager } from 'typeorm';
import { Identity } from '../../src/modules/identities/identity.entity';
import { RoleAssignmentWorker } from '../../src/modules/roles/role-assignment.worker';
import { RoleAssignment } from '../../src/modules/roles/role-membership.entities';
import { RolesController } from '../../src/modules/roles/roles.operations';
import { Roles } from '../../src/modules/roles/roles.service';
import { TenantContext } from '../../src/platform/database/tenant-context';

function fixture() {
  let evaluations = 0,
    deleted = 0,
    claims = 0;
  const source = {
    query: async () => {
      claims++;
      return [{ tenant_id: 'tenant', role_id: 'role' }];
    },
  };
  const manager = {
    query: async (sql: string) => {
      if (sql.includes('pg_try_advisory_xact_lock')) return [{ acquired: true }];
      if (sql.startsWith('DELETE')) {
        deleted++;
        return [];
      }
      return [{ role_id: 'role' }];
    },
    findOneBy: async () => ({ id: 'role' }),
  };
  const roles = {
    run: async (tenant: string, actor: string, work: Function) => {
      assert.deepEqual([tenant, actor], ['tenant', 'system:role-rule']);
      return work(manager);
    },
    reconcile: async () => {
      evaluations++;
      await setImmediate();
    },
  };
  const worker = new RoleAssignmentWorker(source as any, roles as any);
  return { worker, roles, manager, source, stats: () => ({ evaluations, deleted, claims }) };
}

test('overlapping worker polls share one run and delete work only after evaluation', async () => {
  const f = fixture();
  await Promise.all([f.worker.drain(), f.worker.drain(), f.worker.drain()]);
  assert.deepEqual(f.stats(), { evaluations: 1, deleted: 1, claims: 1 });
  await f.worker.onModuleDestroy();
  await f.worker.drain();
  assert.equal(f.stats().claims, 1);
});

test('jobs held by another worker are not evaluated or deleted', async () => {
  const f = fixture();
  f.manager.query = async (sql) =>
    sql.includes('pg_try_advisory_xact_lock') ? [{ acquired: true }] : [];
  await f.worker.drain();
  assert.deepEqual(f.stats(), { evaluations: 0, deleted: 0, claims: 1 });
});

test('a busy governance tenant is skipped without consuming or retrying its role job', async () => {
  const f = fixture();
  f.manager.query = async () => [{ acquired: false }];
  await f.worker.drain();
  assert.deepEqual(f.stats(), { evaluations: 0, deleted: 0, claims: 1 });
});

test('idle worker performs no rule evaluation', async () => {
  const f = fixture();
  f.source.query = async () => [];
  await f.worker.drain();
  assert.equal(f.stats().evaluations, 0);
});

test('failed evaluation keeps durable work and schedules a retry', async (t) => {
  const previous = process.env.API_ERROR_LOG_FILE;
  process.env.API_ERROR_LOG_FILE = `/tmp/identitybox-role-worker-${randomUUID()}.log`;
  t.mock.method(console, 'error', () => {});
  const { unlinkSync } = await import('node:fs');
  t.after(() => {
    unlinkSync(process.env.API_ERROR_LOG_FILE!);
    if (previous === undefined) delete process.env.API_ERROR_LOG_FILE;
    else process.env.API_ERROR_LOG_FILE = previous;
  });
  const f = fixture();
  let retries = 0;
  f.roles.reconcile = async () => {
    throw new Error('Runner unavailable');
  };
  const query = f.manager.query;
  f.manager.query = async (sql) => {
    if (sql.startsWith('UPDATE')) {
      assert.match(sql, /interval '1 minute'/);
      retries++;
      return [];
    }
    return query(sql);
  };
  await f.worker.drain();
  assert.equal(f.stats().deleted, 0);
  assert.equal(retries, 1);
});

test(
  'durable role jobs maintain stored counts after rule and identity changes',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize(),
      app = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Role worker ${randomUUID()}`,
      ]);
      const context = new TenantContext(app);
      const run = <T>(work: (m: EntityManager) => Promise<T>) =>
        context.run(tenant.id, 'test', work);
      const service = new Roles(context, {} as any, { queueIn: async () => {} } as any);
      const controller = new RolesController(service);
      // Limit discovery to this fixture while using real tenant transactions and locks.
      const source = {
        query: () =>
          run((m) =>
            m.query(
              'SELECT tenant_id,role_id FROM role_assignment_tasks WHERE tenant_id=$1 AND next_attempt_at<=now()',
              [tenant.id],
            ),
          ),
      };
      const worker = new RoleAssignmentWorker(source as any, service);
      const identity = await run((m) =>
        m.save(
          Identity,
          m.create(Identity, {
            tenantId: tenant.id,
            displayName: 'Matching',
            attributes: { department: 'Finance' },
          }),
        ),
      );
      let role = await service.save(tenant.id, 'test', {
        name: 'Finance',
        assignmentRule: {
          type: 'filter',
          filter: { kind: 'condition', field: 'displayName', op: 'eq', value: 'Matching' },
        },
      });
      const list = async () =>
        (await controller.directory(tenant.id, { userId: 'test' } as any)).items;
      const pending = () =>
        run((m) =>
          m.query('SELECT role_id FROM role_assignment_tasks WHERE tenant_id=$1', [tenant.id]),
        );
      assert.equal(
        (await list())[0].matchingIdentityCount,
        0,
        'saving and listing must not evaluate rules',
      );
      assert.equal((await pending()).length, 1);
      await Promise.all([worker.drain(), worker.drain()]);
      assert.equal((await list())[0].matchingIdentityCount, 1);
      assert.equal((await pending()).length, 0);
      await worker.drain();
      assert.equal(
        await run((m) => m.countBy(RoleAssignment, { tenantId: tenant.id })),
        1,
        'idle polling must not repeat assignments',
      );
      role = await service.save(
        tenant.id,
        'test',
        { name: 'Renamed', version: role.version },
        role.id,
      );
      assert.equal((await pending()).length, 0, 'unrelated role edits must not enqueue evaluation');
      await run((m) =>
        m.insert(RoleAssignment, {
          tenantId: tenant.id,
          roleId: role.id,
          identityId: identity.id,
          source: 'access-request',
        }),
      );
      assert.equal(
        (await list())[0].matchingIdentityCount,
        1,
        'multiple assignment sources count one identity',
      );
      await run((m) =>
        m.update(
          Identity,
          { tenantId: tenant.id, id: identity.id },
          { displayName: 'Changed', attributes: { department: 'Sales' } },
        ),
      );
      assert.equal((await pending()).length, 1);
      await worker.drain();
      assert.equal(
        await run((m) =>
          m.countBy(RoleAssignment, {
            tenantId: tenant.id,
            source: 'assignment-rule',
            status: 'active',
          }),
        ),
        0,
      );
      assert.equal(
        (await list())[0].matchingIdentityCount,
        1,
        'manual grants survive rule changes',
      );
      await run((m) =>
        m.update(
          RoleAssignment,
          { tenantId: tenant.id, source: 'access-request' },
          { status: 'revoked' },
        ),
      );
      assert.equal((await list())[0].matchingIdentityCount, 0);
      await run((m) =>
        m.update(
          Identity,
          { tenantId: tenant.id, id: identity.id },
          { displayName: 'Matching', attributes: { department: 'Finance' } },
        ),
      );
      await worker.drain();
      assert.equal((await list())[0].matchingIdentityCount, 1);
      await service.save(
        tenant.id,
        'test',
        { name: role.name, version: role.version, assignmentRule: null },
        role.id,
      );
      await worker.drain();
      assert.equal(
        (await list())[0].matchingIdentityCount,
        0,
        'removing a rule revokes stored automatic grants',
      );
      await worker.onModuleDestroy();
    } finally {
      await app.destroy();
      await admin.destroy();
    }
  },
);
