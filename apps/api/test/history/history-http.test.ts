import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { domainFetch } from '../support/api-test-client';

test(
  'history JSON transport validates queries and enforces live tenant/admin authorization',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.NODE_ENV = 'development';
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createTenant } = await import('../../src/modules/tenants/tenant-create');
    const { createApp } = await import('../../src/main');
    const { AuthService } = await import('../../src/modules/authentication/auth.service');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const tenant = await createTenant(
      admin,
      'History HTTP ' + randomUUID(),
      randomUUID() + '@example.test',
    );
    const other = await createTenant(
      admin,
      'Other history HTTP ' + randomUUID(),
      randomUUID() + '@example.test',
    );
    const [owner] = await admin.query('SELECT id,email FROM users WHERE tenant_id=$1', [tenant.id]);
    const [identity] = await admin.query(
      "INSERT INTO identities(tenant_id,display_name) VALUES($1,'History reader') RETURNING id",
      [tenant.id],
    );
    const [reader] = await admin.query(
      'INSERT INTO users(tenant_id,identity_id,email) VALUES($1,$2,$3) RETURNING id',
      [tenant.id, identity.id, randomUUID() + '@example.test'],
    );
    await admin.query(
      "INSERT INTO platform_memberships(tenant_id,user_id,permission_id) SELECT $1,$2,id FROM platform_permissions WHERE tenant_id=$1 AND capability='platform.login'",
      [tenant.id, reader.id],
    );
    const app = await createApp();
    try {
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      const auth = app.get(AuthService);
      const token = await admin.transaction((m) => auth.issue(m, tenant.id, owner.id, 'session'));
      const readerToken = await admin.transaction((m) =>
        auth.issue(m, tenant.id, reader.id, 'session'),
      );
      const request = (path: string, bearer = token, tenantId = tenant.id) =>
        domainFetch(`${base}/api/${path}`, {
          headers: { 'X-Tenant-Id': tenantId, Authorization: `Bearer ${bearer}` },
        });
      const accountPage = await request('accounts');
      assert.equal(accountPage.status, 200);
      const accounts = ((await accountPage.json()) as any).items;
      assert.ok(accounts.length > 0);
      assert.ok(accounts.some((account: any) => account.lastObservedAt));
      assert.equal((await request('history/types', readerToken)).status, 403);
      assert.equal((await request('history/types', token, other.id)).status, 401);
      assert.equal((await request('history/events?limit=101')).status, 400);
      assert.equal((await request('history/events?before=not-a-sequence')).status, 400);
      assert.equal((await request('history/events?type=unknown_table')).status, 400);
      await admin.transaction(async (m) => {
        await m.query("SELECT set_config('app.actor',$1,true)", [owner.id]);
        await m.query(
          'UPDATE identities SET attributes=\'{"department":"Finance"}\' WHERE tenant_id=$1 AND id=$2',
          [tenant.id, identity.id],
        );
      });
      const res = await request(`history/events?type=identities&objectId=${identity.id}&limit=1`);
      assert.equal(res.status, 200);
      const page = (await res.json()) as any;
      assert.equal(page.items.length, 1);
      assert.equal(page.items[0].actorLabel, owner.email);
      assert.deepEqual(page.items[0].changedFields, ['attributes']);
      assert.equal(typeof page.items[0].sequence, 'string');
      const revision = await request(`history/revisions/${page.items[0].sequence}`);
      assert.equal(revision.status, 200);
      assert.equal(((await revision.json()) as any).snapshot.display_name, 'History reader');
      assert.equal(
        (await request('history/state?type=identities&objectId=' + identity.id + '&at=invalid'))
          .status,
        400,
      );
      const state = await request(
        'history/state?type=identities&objectId=' +
          identity.id +
          '&at=' +
          encodeURIComponent(new Date(Date.now() + 1000).toISOString()),
      );
      assert.equal(state.status, 200);
      assert.equal(((await state.json()) as any).snapshot.display_name, 'History reader');
    } finally {
      await app.close();
      await admin.destroy();
    }
  },
);
