import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { validate } from 'class-validator';
import { Workgroup, WorkgroupMember } from '../../src/modules/workgroups/workgroup.entities';
import { Identity } from '../../src/modules/identities/identity.entity';
import { Workgroups } from '../../src/modules/workgroups/workgroups.service';
import { WorkgroupBody } from '../../src/modules/workgroups/workgroups.dto';

test('workgroup edit validates bounded, unambiguous membership changes', async () => {
  const input = Object.assign(new WorkgroupBody(), {
    name: 'Owners',
    addIdentityIds: [randomUUID()],
    removeIdentityIds: [],
    version: 1,
  });
  assert.deepEqual(await validate(input), []);
  for (const invalid of [
    { identityIds: null },
    { addIdentityIds: null },
    { addIdentityIds: Array.from({ length: 1001 }, () => randomUUID()) },
    { version: 1.2 },
  ]) {
    assert.ok((await validate(Object.assign(new WorkgroupBody(), input, invalid))).length);
  }
  const service = new Workgroups({
    run: () => {
      throw Error('must not query');
    },
  } as any);
  const member = randomUUID();
  await assert.rejects(
    service.save('tenant', 'actor', { name: 'Owners', identityIds: [], addIdentityIds: [] }),
    /Choose replacement/,
  );
  await assert.rejects(
    service.save('tenant', 'actor', {
      name: 'Owners',
      addIdentityIds: [member],
      removeIdentityIds: [member],
    }),
    /non-overlapping/,
  );
  await assert.rejects(service.directory('tenant', 'actor', '', -1), /Invalid search/);
  await assert.rejects(
    service.memberPage('tenant', 'actor', member, 'x'.repeat(201)),
    /Invalid search/,
  );
});

test(
  'large workgroup browsing and staged member updates preserve unseen members and reject stale or foreign edits',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const source = new DataSource({
      type: 'postgres',
      url: process.env.TEST_DATABASE_URL,
      entities: [Workgroup, WorkgroupMember, Identity],
    });
    await source.initialize();
    const runner = source.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    const tenant = randomUUID(),
      foreign = randomUUID(),
      group = randomUUID(),
      otherGroup = randomUUID(),
      outsider = randomUUID(),
      addition = randomUUID();
    const base = `id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1`;
    try {
      await runner.query(
        `CREATE TEMP TABLE identities (${base}, display_name text NOT NULL, email text, status text NOT NULL DEFAULT 'active', kind text NOT NULL DEFAULT 'human', manager_id uuid, owner_identity_id uuid, owner_workgroup_id uuid, source_account_type text NOT NULL DEFAULT 'user', source text, external_id text, attributes jsonb NOT NULL DEFAULT '{}'::jsonb) ON COMMIT DROP`,
      );
      await runner.query(
        `CREATE TEMP TABLE workgroups (${base}, name text NOT NULL, description text) ON COMMIT DROP`,
      );
      await runner.query(
        `CREATE TEMP TABLE workgroup_members (${base}, workgroup_id uuid NOT NULL, identity_id uuid NOT NULL, UNIQUE(tenant_id,workgroup_id,identity_id)) ON COMMIT DROP`,
      );
      await runner.query(
        `INSERT INTO workgroups(id,tenant_id,name) VALUES ($1,$2,'Owners'),($3,$4,'Foreign owners')`,
        [group, tenant, otherGroup, foreign],
      );
      await runner.query(
        `INSERT INTO identities(id,tenant_id,display_name,email,attributes) SELECT md5('member-' || n)::uuid,$1,'Member ' || lpad(n::text,6,'0'),'member-' || n || '@example.test','{"private":"not returned"}'::jsonb FROM generate_series(1,100000) n`,
        [tenant],
      );
      await runner.query(
        `INSERT INTO workgroup_members(tenant_id,workgroup_id,identity_id) SELECT $1,$2,id FROM identities WHERE tenant_id=$1`,
        [tenant, group],
      );
      await runner.query(
        `INSERT INTO identities(id,tenant_id,display_name) VALUES ($1,$2,'Foreign member'),($3,$4,'Literal 50%_ person')`,
        [outsider, foreign, addition, tenant],
      );
      // Use one connection and connection-local tables; every service call gets a savepoint.
      const service = new Workgroups({
        run: async (_tenant: string, _request: string, work: (m: any) => Promise<any>) => {
          await runner.query('SAVEPOINT operation');
          try {
            const result = await work(runner.manager);
            await runner.query('RELEASE SAVEPOINT operation');
            return result;
          } catch (error) {
            await runner.query('ROLLBACK TO SAVEPOINT operation');
            throw error;
          }
        },
      } as any);
      const page = await service.directory(tenant, 'actor');
      assert.equal(page.total, 1);
      assert.equal(page.items[0].memberCount, 100000);
      assert.ok(!('identities' in page.items[0]));
      const members = await service.memberPage(tenant, 'actor', group, 'Member', 2500);
      assert.equal(members.total, 100000);
      assert.equal(members.items.length, 50);
      assert.equal(members.items[0].displayName, 'Member 002501');
      assert.equal(Object.prototype.hasOwnProperty.call(members.items[0], 'attributes'), false);
      const candidates = await service.memberPage(tenant, 'actor', group, '50%_', 0, true);
      assert.deepEqual(
        candidates.items.map((item) => item.id),
        [addition],
      );
      assert.equal((await service.memberPage(tenant, 'actor', group, '', 0, true)).total, 1);
      await assert.rejects(service.memberPage(tenant, 'actor', otherGroup), /Workgroup not found/);
      const first = members.items[0].id;
      const saved = await service.save(
        tenant,
        'actor',
        { name: 'Owners', version: 1, addIdentityIds: [addition], removeIdentityIds: [first] },
        group,
      );
      assert.equal(saved.version, 2);
      assert.ok('memberCount' in saved);
      assert.ok(!('identities' in saved));
      assert.equal((await service.summary(runner.manager, tenant, group)).memberCount, 100000);
      assert.equal((await service.memberPage(tenant, 'actor', group, 'Member 002501')).total, 0);
      assert.equal(
        (await service.memberPage(tenant, 'actor', group, '50%_')).items[0].id,
        addition,
      );
      await assert.rejects(
        service.save(
          tenant,
          'actor',
          { name: 'Owners', version: 1, removeIdentityIds: [addition] },
          group,
        ),
        /Workgroup changed/,
      );
      await assert.rejects(
        service.save(
          tenant,
          'actor',
          { name: 'Owners', version: 2, addIdentityIds: [outsider] },
          group,
        ),
        /not found in this tenant/,
      );
      assert.equal((await service.summary(runner.manager, tenant, group)).version, 2);
      const again = await service.save(
        tenant,
        'actor',
        { name: 'Owners', version: 2, addIdentityIds: [addition], removeIdentityIds: [outsider] },
        group,
      );
      assert.equal(again.version, 3);
      assert.equal((again as { memberCount: number }).memberCount, 100000);
      const legacy = await service.save(
        tenant,
        'actor',
        { name: 'Owners', version: 3, identityIds: [addition] },
        group,
      );
      assert.ok('identities' in legacy);
      assert.equal(legacy.identities.length, 1);
      const empty = await service.save(tenant, 'actor', {
        name: 'Empty group',
        addIdentityIds: [],
      });
      assert.equal((empty as { memberCount: number }).memberCount, 0);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
      await source.destroy();
    }
  },
);
