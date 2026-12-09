import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { Roles } from '../../src/modules/roles/roles.service';
import { Role } from '../../src/modules/roles/role.entity';
import {
  RoleAssignment,
  RoleAuthorization,
  RoleInclusion,
} from '../../src/modules/roles/role-membership.entities';
import { Identity } from '../../src/modules/identities/identity.entity';

test('role member search validates paging before opening a tenant transaction', async () => {
  const service = new Roles(
    {
      run: () => {
        throw Error('must not query');
      },
    } as any,
    {} as any,
    {} as any,
  );
  await assert.rejects(
    service.directory('tenant', 'actor', '', 0, 'invalid'),
    /Invalid role search/,
  );
  await assert.rejects(service.directory('tenant', 'actor', '', -1), /Invalid role search/);
  for (const [search, offset] of [
    ['x'.repeat(201), 0],
    [[], 0],
    ['', -1],
    ['', 0.5],
    ['', 10000001],
  ] as const) {
    await assert.rejects(
      service.memberPage('tenant', 'actor', 'role', search as string, offset),
      /Invalid member search/,
    );
  }
});

test(
  'role member pages retain overlapping current grants, count distinct identities, and isolate tenants across 100000 members',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const source = new DataSource({
      type: 'postgres',
      url: process.env.TEST_DATABASE_URL,
      entities: [Role, RoleAssignment, RoleAuthorization, RoleInclusion, Identity],
    });
    await source.initialize();
    const runner = source.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    const tenant = randomUUID(),
      foreign = randomUUID(),
      role = randomUUID(),
      foreignRole = randomUUID(),
      outsider = randomUUID(),
      literal = randomUUID();
    const base = `id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1`;
    try {
      await runner.query(
        `CREATE TEMP TABLE identities (${base}, display_name text NOT NULL, email text, status text NOT NULL DEFAULT 'active', kind text NOT NULL DEFAULT 'human', manager_id uuid, owner_identity_id uuid, owner_workgroup_id uuid, source_account_type text NOT NULL DEFAULT 'user', source text, external_id text, attributes jsonb NOT NULL DEFAULT '{}'::jsonb) ON COMMIT DROP`,
      );
      await runner.query(
        `CREATE TEMP TABLE roles (${base}, name text NOT NULL, description text, kind text NOT NULL DEFAULT 'business', status text NOT NULL DEFAULT 'active', owner_identity_id uuid, owner_workgroup_id uuid, assignment_rule jsonb, eligible_identity_types jsonb NOT NULL DEFAULT '[]'::jsonb) ON COMMIT DROP`,
      );
      await runner.query(
        `CREATE TEMP TABLE role_assignments (${base}, role_id uuid NOT NULL, identity_id uuid NOT NULL, source text NOT NULL, reason text, status text NOT NULL DEFAULT 'active', valid_from timestamptz NOT NULL DEFAULT now(), valid_until timestamptz) ON COMMIT DROP`,
      );
      await runner.query(
        `CREATE TEMP TABLE role_inclusions (${base},role_id uuid NOT NULL,included_role_id uuid NOT NULL) ON COMMIT DROP`,
      );
      await runner.query(
        `CREATE TEMP TABLE role_authorizations (${base},role_id uuid NOT NULL,authorization_id uuid NOT NULL, account_type text) ON COMMIT DROP`,
      );
      await runner.query(
        `INSERT INTO roles(id,tenant_id,name) VALUES($1,$2,'Finance'),($3,$4,'Other tenant')`,
        [role, tenant, foreignRole, foreign],
      );
      await runner.query(
        `INSERT INTO identities(id,tenant_id,display_name,email,attributes) SELECT md5('role-person-' || n)::uuid,$1,'Person ' || lpad(n::text,6,'0'),'person-' || n || '@example.test','{"private":"not returned"}'::jsonb FROM generate_series(1,100000) n`,
        [tenant],
      );
      await runner.query(
        `INSERT INTO role_assignments(tenant_id,role_id,identity_id,source,reason,valid_from) SELECT $1,$2,id,'assignment-rule','Matched Finance',now()-interval '2 days' FROM identities WHERE tenant_id=$1`,
        [tenant, role],
      );
      const first = (
        await runner.query(
          `SELECT id FROM identities WHERE tenant_id=$1 ORDER BY display_name LIMIT 1`,
          [tenant],
        )
      )[0].id;
      await runner.query(
        `INSERT INTO role_assignments(tenant_id,role_id,identity_id,source,reason,valid_from,valid_until,status) VALUES
      ($1,$2,$3,'access-request','Approved access',now()-interval '1 day',now()+interval '30 days','active'),
      ($1,$2,$3,'manual','Expired',now()-interval '2 days',now(),'active'),
      ($1,$2,$3,'manual','Future',now()+interval '1 day',NULL,'active'),
      ($1,$2,$3,'manual','Revoked',now()-interval '1 day',NULL,'revoked')`,
        [tenant, role, first],
      );
      await runner.query(
        `INSERT INTO identities(id,tenant_id,display_name) VALUES($1,$2,'Other tenant'),($3,$4,'Literal 50%_ member')`,
        [outsider, foreign, literal, tenant],
      );
      await runner.query(
        `INSERT INTO role_assignments(tenant_id,role_id,identity_id,source,reason) VALUES($1,$2,$3,'manual','Foreign grant'),($4,$5,$6,'manual','Literal grant')`,
        [foreign, foreignRole, outsider, tenant, role, literal],
      );
      const service = new Roles(
        {
          run: (_tenant: string, _request: string, work: (m: any) => Promise<any>) =>
            work(runner.manager),
        } as any,
        {} as any,
        {} as any,
      );
      const legacy = await service.detail(foreign, 'actor', foreignRole);
      assert.equal(legacy.members.length, 1);
      assert.equal(legacy.members[0].identity?.id, outsider);
      await runner.query(
        `INSERT INTO roles(id,tenant_id,name) SELECT md5('directory-role-' || n)::uuid,$1,'Role ' || lpad(n::text,3,'0') FROM generate_series(0,110) n`,
        [tenant],
      );
      const directory = await service.directory(tenant, 'actor', 'Role', 50);
      assert.equal(directory.total, 111);
      assert.equal(directory.items.length, 50);
      assert.equal(directory.items[0].name, 'Role 050');
      assert.ok(directory.items.every((item) => item.matchingIdentityCount === 0));
      const counted = await service.directory(tenant, 'actor', 'Finance');
      assert.equal(counted.items[0].matchingIdentityCount, 100001);
      assert.equal((await service.directory(tenant, 'actor', 'Finance', 0, role)).total, 0);
      assert.equal((await service.directory(tenant, 'actor', 'Other tenant')).total, 0);
      await runner.query(`INSERT INTO roles(id,tenant_id,name) VALUES($1,$2,'Literal 50%_ role')`, [
        randomUUID(),
        tenant,
      ]);
      assert.equal((await service.directory(tenant, 'actor', '50%_')).total, 1);
      const summary = await service.detail(tenant, 'actor', role, false);
      assert.deepEqual(summary.members, []);
      assert.equal(summary.matchingIdentityCount, 100001);
      const page = await service.memberPage(tenant, 'actor', role, 'Person', 2500);
      assert.equal(page.total, 100001);
      assert.equal(page.identityCount, 100000);
      assert.equal(page.roleIdentityCount, 100001);
      assert.equal(page.items.length, 50);
      assert.equal(page.items[0].identity.displayName, 'Person 002500');
      assert.equal(
        Object.prototype.hasOwnProperty.call(page.items[0].identity, 'attributes'),
        false,
      );
      const overlapping = await service.memberPage(tenant, 'actor', role, 'Person 000001');
      assert.equal(overlapping.total, 2);
      assert.equal(overlapping.identityCount, 1);
      assert.deepEqual(
        overlapping.items.map((item) => item.reason),
        ['Approved access', 'Matched Finance'],
      );
      assert.equal(overlapping.items[0].source, 'access-request');
      assert.ok(overlapping.items[0].validUntil);
      assert.equal(overlapping.items[1].validUntil, null);
      assert.equal(
        (await service.memberPage(tenant, 'actor', role, 'person-99999@example.test')).total,
        1,
      );
      assert.deepEqual(
        (await service.memberPage(tenant, 'actor', role, '50%_')).items.map(
          (item) => item.identity.id,
        ),
        [literal],
      );
      assert.equal((await service.memberPage(tenant, 'actor', role, 'Other tenant')).total, 0);
      await assert.rejects(service.memberPage(tenant, 'actor', foreignRole), /Role not found/);
      const missing = await service.memberPage(tenant, 'actor', role, 'No match');
      assert.equal(missing.total, 0);
      assert.deepEqual(missing.items, []);
      const beyond = await service.memberPage(tenant, 'actor', role, '', 100100);
      assert.equal(beyond.total, 100002);
      assert.deepEqual(beyond.items, []);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
      await source.destroy();
    }
  },
);
