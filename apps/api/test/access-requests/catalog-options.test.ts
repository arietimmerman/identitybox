import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { AccessRequestsController } from '../../src/modules/access-requests/access-requests.operations';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import { catalogOptionsQuery } from '../../src/modules/access-requests/catalog-options';

test('request catalog rejects malformed filters before opening a transaction', async () => {
  const service = new AccessRequests(
    {
      run: () => {
        throw Error('must not query');
      },
    } as any,
    {} as any,
    {} as any,
  );
  for (const [search, type, application, offset] of [
    ['x'.repeat(201), 'all', '', 0],
    ['', 'unknown', '', 0],
    ['', 'all', 'x'.repeat(201), 0],
    ['', 'all', '', -1],
    ['', 'all', '', 0.5],
    ['', 'all', '', 10000001],
  ] as const) {
    await assert.rejects(
      service.catalogPage('tenant', 'actor', search, type, application, offset),
      /Invalid catalog/,
    );
  }
});

test(
  'request catalog pages a million entitlements with workflow, tenant and literal-search boundaries',
  { skip: !process.env.TEST_DATABASE_URL || process.env.TEST_SCALE !== '1' },
  async () => {
    const source = new DataSource({ type: 'postgres', url: process.env.TEST_DATABASE_URL });
    await source.initialize();
    const runner = source.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    const tenant = randomUUID(),
      foreign = randomUUID(),
      workflow = randomUUID(),
      paused = randomUUID(),
      finance = randomUUID(),
      hr = randomUUID(),
      role = randomUUID(),
      literal = randomUUID();
    try {
      await runner.query(
        `CREATE TEMP TABLE roles (id uuid PRIMARY KEY,tenant_id uuid,name text,description text,status text) ON COMMIT DROP`,
      );
      await runner.query(
        `CREATE TEMP TABLE authorizations (id uuid PRIMARY KEY,tenant_id uuid,name text,description text,status text,application_id uuid) ON COMMIT DROP`,
      );
      await runner.query(
        `CREATE TEMP TABLE applications (id uuid PRIMARY KEY,tenant_id uuid,name text) ON COMMIT DROP`,
      );
      await runner.query(
        `CREATE TEMP TABLE access_workflows (id uuid PRIMARY KEY,tenant_id uuid,active boolean) ON COMMIT DROP`,
      );
      await runner.query(
        `CREATE TEMP TABLE access_workflow_bindings (tenant_id uuid,target_role_id uuid,target_authorization_id uuid,workflow_id uuid,action text,UNIQUE NULLS NOT DISTINCT(tenant_id,target_role_id,target_authorization_id,action)) ON COMMIT DROP`,
      );
      await runner.query(`INSERT INTO applications VALUES ($1,$2,'Finance'),($3,$2,'HR')`, [
        finance,
        tenant,
        hr,
      ]);
      await runner.query(`INSERT INTO access_workflows VALUES($1,$2,true),($3,$2,false)`, [
        workflow,
        tenant,
        paused,
      ]);
      await runner.query(
        `INSERT INTO authorizations SELECT md5('catalog-' || n)::uuid,$1,'Access ' || lpad(n::text,7,'0'),'Read reports','active',CASE WHEN n%2=0 THEN $2::uuid ELSE $3::uuid END FROM generate_series(1,1000000) n`,
        [tenant, finance, hr],
      );
      await runner.query(
        `INSERT INTO access_workflow_bindings SELECT tenant_id,NULL::uuid,id,$1,'grant' FROM authorizations`,
        [workflow],
      );
      await runner.query(
        `INSERT INTO roles VALUES($1,$2,'Access 0000001','Business role','active')`,
        [role, tenant],
      );
      await runner.query(`INSERT INTO access_workflow_bindings VALUES($1,$2,NULL,$3,'grant')`, [
        tenant,
        role,
        workflow,
      ]);
      await runner.query(
        `INSERT INTO authorizations VALUES($1,$2,'Literal 100%_ access',NULL,'active',$3)`,
        [literal, tenant, finance],
      );
      await runner.query(`INSERT INTO access_workflow_bindings VALUES($1,NULL,$2,$3,'grant')`, [
        tenant,
        literal,
        workflow,
      ]);
      for (const [name, status, workflowId, action] of [
        ['Inactive target', 'inactive', workflow, 'grant'],
        ['Paused workflow', 'active', paused, 'grant'],
        ['Removal only', 'active', workflow, 'remove'],
        ['No workflow', 'active', null, 'grant'],
      ] as const) {
        const id = randomUUID();
        await runner.query(`INSERT INTO authorizations VALUES($1,$2,$3,NULL,$4,$5)`, [
          id,
          tenant,
          name,
          status,
          finance,
        ]);
        if (workflowId)
          await runner.query(`INSERT INTO access_workflow_bindings VALUES($1,NULL,$2,$3,$4)`, [
            tenant,
            id,
            workflowId,
            action,
          ]);
      }
      const other = randomUUID(),
        otherWorkflow = randomUUID();
      await runner.query(`INSERT INTO roles VALUES($1,$2,'Foreign role',NULL,'active')`, [
        other,
        foreign,
      ]);
      await runner.query(`INSERT INTO access_workflows VALUES($1,$2,true)`, [
        otherWorkflow,
        foreign,
      ]);
      await runner.query(`INSERT INTO access_workflow_bindings VALUES($1,$2,NULL,$3,'grant')`, [
        foreign,
        other,
        otherWorkflow,
      ]);
      const lookup = async (search = '', type = 'all', application = '', offset = 0) => {
        const query = catalogOptionsQuery(tenant, search, type, application, offset);
        return (await runner.query(query.sql, query.parameters))[0] as {
          total: number;
          items: {
            targetType: string;
            targetId: string;
            name: string;
            application: string | null;
          }[];
        };
      };
      const page = await lookup('', 'all', '', 2500);
      assert.equal(page.total, 1000002);
      assert.equal(page.items.length, 50);
      const next = await lookup('', 'all', '', 2550);
      assert.equal(new Set([...page.items, ...next.items].map((item) => item.targetId)).size, 100);
      const roles = await lookup('', 'role');
      assert.equal(roles.total, 1);
      assert.equal(roles.items[0].targetId, role);
      const applications = await lookup('', 'all', 'Finance');
      assert.equal(applications.total, 500001);
      assert.ok(
        applications.items.every(
          (item) => item.application === 'Finance' && item.targetType === 'authorization',
        ),
      );
      const wildcard = await lookup('100%_');
      assert.deepEqual(
        wildcard.items.map((item) => item.targetId),
        [literal],
      );
      const description = await lookup('Business role');
      assert.equal(description.total, 1);
      assert.equal(description.items[0].targetId, role);
      for (const name of [
        'Inactive target',
        'Paused workflow',
        'Removal only',
        'No workflow',
        'Foreign role',
      ])
        assert.equal((await lookup(name)).total, 0);
      const beyond = await lookup('', 'role', '', 50);
      assert.equal(beyond.total, 1);
      assert.deepEqual(beyond.items, []);
      await runner.query('UPDATE access_workflows SET active=false WHERE id=$1', [workflow]);
      assert.equal((await lookup('', 'role')).total, 0);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
      await source.destroy();
    }
  },
);

test('request context omits the catalog lookup until the user opens the picker', async () => {
  const controller = new AccessRequestsController({
    run: (_tenant: string, _actor: string, work: Function) => work({}),
    requester: async () => ({
      id: 'identity',
      displayName: 'Alex Morgan',
      email: 'alex@example.test',
    }),
    policy: async () => ({ allowSelf: true, delegation: [] }),
    catalog: () => {
      throw Error('must not load full catalog');
    },
  } as any);
  const result = await controller.catalog('tenant', { userId: 'actor' } as any, 'false');
  assert.deepEqual(result.items, []);
  assert.equal(result.requester.id, 'identity');
  assert.equal(result.requester.email, 'alex@example.test');
  assert.throws(
    () => controller.catalog('tenant', { userId: 'actor' } as any, 'invalid'),
    /Invalid catalog context/,
  );
});
