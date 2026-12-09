import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import {
  identityAccessQuery,
  identityAttributeValuesQuery,
  identityQuery,
} from '../../src/contracts/identities';
import { domainFetch } from '../support/api-test-client';

test('identity filters validate pagination, sorting and identifiers', () => {
  assert.equal(identityQuery.safeParse({}).success, true);
  assert.equal(
    identityQuery.safeParse({ offset: '25', limit: '50', status: 'on-leave', hasAccounts: 'no' })
      .success,
    true,
  );
  for (const query of [
    { offset: '-1' },
    { limit: '101' },
    { limit: '0' },
    { offset: '1.5' },
    { sort: 'attributes' },
    { direction: 'DROP' },
    { applicationId: 'bad' },
    { hasAccounts: 'maybe' },
  ])
    assert.equal(identityQuery.safeParse(query).success, false, JSON.stringify(query));
});
test('access comparison validates filters and bounds', () => {
  assert.equal(identityAccessQuery.safeParse({}).success, true);
  for (const query of [
    { view: 'invalid' },
    { state: 'invalid' },
    { limit: 101 },
    { offset: -1 },
    { roleId: 'invalid' },
  ])
    assert.equal(identityAccessQuery.safeParse(query).success, false);
});
test('attribute value search validates required attribute and bounds search input', () => {
  assert.equal(
    identityAttributeValuesQuery.safeParse({ attribute: 'attributes.department', search: 'Fin' })
      .success,
    true,
  );
  for (const query of [{}, { attribute: 123 }, { attribute: 'kind', search: 'x'.repeat(201) }])
    assert.equal(identityAttributeValuesQuery.safeParse(query).success, false);
});

test(
  'identity directory filters, pagination and account access remain tenant scoped',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createApp } = await import('../../src/main');
    const { hashToken } = await import('../../src/modules/authentication/auth.context');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const app = await createApp();
    try {
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Directory ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Other ${randomUUID()}`,
      ]);
      const [user] = await admin.query(
        'INSERT INTO users(tenant_id,email) VALUES($1,$2) RETURNING id',
        [tenant.id, `${randomUUID()}@example.test`],
      );
      const token = randomBytes(32).toString('base64url');
      const [alice] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name,email,source,external_id,attributes) VALUES($1,'Alice','alice@example.test','HR','alice-hr',$2) RETURNING id",
        [tenant.id, { department: 'Research', percent: '100%' }],
      );
      const [bob] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name,status) VALUES($1,'Bob','inactive') RETURNING id",
        [tenant.id],
      );
      const [foreign] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Foreign') RETURNING id",
        [other.id],
      );
      const [application] = await admin.query(
        "INSERT INTO applications(tenant_id,name,connector_config) VALUES($1,'Directory app',$2) RETURNING id",
        [tenant.id, { secret: 'must-not-return' }],
      );
      const [authorization] = await admin.query(
        "INSERT INTO authorizations(tenant_id,application_id,external_id,name,kind,privileged) VALUES($1,$2,'admin','Administrator','group',true) RETURNING id",
        [tenant.id, application.id],
      );
      // Sessions now require a linked identity and effective platform membership.
      await admin.query('UPDATE users SET identity_id=$2 WHERE id=$1', [user.id, alice.id]);
      await admin.query(
        "INSERT INTO platform_permissions(id,tenant_id,capability) VALUES($1,$2,'platform.login')",
        [authorization.id, tenant.id],
      );
      await admin.query(
        'INSERT INTO platform_memberships(tenant_id,user_id,permission_id) VALUES($1,$2,$3)',
        [tenant.id, user.id, authorization.id],
      );
      for (const username of ['alice', 'alice-admin']) {
        const [account] = await admin.query(
          'INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username) VALUES($1,$2,$3,$4,$4) RETURNING id',
          [tenant.id, application.id, alice.id, username],
        );
        await admin.query(
          "INSERT INTO account_authorizations(tenant_id,application_id,account_id,authorization_id,source) VALUES($1,$2,$3,$4,'connector')",
          [tenant.id, application.id, account.id, authorization.id],
        );
      }
      await admin.query(
        "INSERT INTO auth_tokens(hash,tenant_id,user_id,kind,expires_at) VALUES($1,$2,$3,'session',now()+interval '1 hour')",
        [hashToken(token), tenant.id, user.id],
      );
      await app.listen(0, '127.0.0.1');
      const origin = await app.getUrl();
      async function request(path: string) {
        const response = await domainFetch(`${origin}/api/identities${path}`, {
          headers: { 'X-Tenant-Id': tenant.id, Authorization: `Bearer ${token}` },
        });
        return { status: response.status, body: (await response.json()) as any };
      }
      assert.equal(
        (await request('?limit=1')).status,
        403,
        'self-service users cannot read the unrestricted directory',
      );
      assert.equal((await request(`/${alice.id}`)).status, 403);
      assert.equal((await request(`/${alice.id}/access`)).status, 403);
      assert.equal((await request('/attribute-values?attribute=displayName')).status, 403);
      await admin.query(
        "UPDATE platform_permissions SET capability='platform.admin' WHERE tenant_id=$1 AND id=$2",
        [tenant.id, authorization.id],
      );
      await admin.query(
        "INSERT INTO identity_types(tenant_id,key,display_name,statuses) VALUES($1,'human','Human',$2) ON CONFLICT (tenant_id,key) DO UPDATE SET statuses=EXCLUDED.statuses",
        [tenant.id, JSON.stringify(['active', 'inactive', 'on-leave'])],
      );
      for (const [key, dataType] of [
        ['department', 'string'],
        ['flags', 'boolean'],
        ['percent', 'string'],
      ]) {
        await admin.query(
          "INSERT INTO identity_attribute_definitions(tenant_id,identity_type,key,display_name,data_type) VALUES($1,'human',$2,$2,$3)",
          [tenant.id, key, dataType],
        );
      }
      await admin.query('UPDATE identities SET attributes = attributes || $2::jsonb WHERE id=$1', [
        alice.id,
        JSON.stringify({ flags: [false, true] }),
      ]);
      assert.deepEqual((await request('/attribute-values?attribute=displayName')).body.items, [
        'Alice',
        'Bob',
      ]);
      assert.deepEqual(
        (await request('/attribute-values?attribute=status&search=leave')).body.items,
        ['on-leave'],
      );
      assert.deepEqual(
        (await request('/attribute-values?attribute=attributes.department&search=rese')).body.items,
        ['Research'],
      );
      assert.deepEqual((await request('/attribute-values?attribute=attributes.flags')).body.items, [
        'false',
        'true',
      ]);
      assert.deepEqual(
        (await request('/attribute-values?attribute=attributes.percent&search=%25')).body.items,
        ['100%'],
      );
      assert.equal((await request('/attribute-values?attribute=attributes.missing')).status, 400);
      assert.equal((await request('/attribute-values?attribute=__proto__')).status, 400);
      const list = await request('?limit=1');
      assert.equal(list.status, 200);
      assert.equal(list.body.total, 2);
      assert.equal(list.body.items[0].id, alice.id);
      assert.equal((await request('?limit=1&offset=1')).body.items[0].id, bob.id);
      for (const filter of [
        'search=research',
        'search=ALICE',
        'search=100%25',
        'status=active',
        'source=HR',
        'hasAccounts=yes',
        `applicationId=${application.id}`,
      ]) {
        const result = await request(`?${filter}`);
        assert.equal(result.status, 200);
        assert.deepEqual(
          result.body.items.map((i: any) => i.id),
          [alice.id],
          filter,
        );
      }
      assert.equal((await request('?hasAccounts=no')).body.items[0].id, bob.id);
      assert.equal(
        (await request(`?applicationId=${application.id}&hasAccounts=no`)).body.total,
        0,
      );
      assert.equal((await request('?search=missing')).body.total, 0);
      assert.equal((await request('?offset=-1')).status, 400);
      assert.equal((await request('/bad-id')).status, 400);
      assert.equal((await request(`/${foreign.id}`)).status, 404);
      const detail = await request(`/${alice.id}`);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.accounts.length, 2);
      assert.equal(detail.body.grants.length, 2);
      assert.equal(detail.body.authorizations.length, 1);
      assert.equal(detail.body.authorizations[0].privileged, true);
      assert.equal(detail.body.identity.attributes.department, 'Research');
      assert.deepEqual(detail.body.applications, [{ id: application.id, name: 'Directory app' }]);
      // A nested role and a direct assignment overlap on one observed entitlement.
      // Another desired entitlement is only present on an inactive account.
      await admin.query(
        "UPDATE accounts SET status='active' WHERE tenant_id=$1 AND username='alice'",
        [tenant.id],
      );
      const [root] = await admin.query(
        "INSERT INTO roles(tenant_id,name) VALUES($1,'Business role') RETURNING id",
        [tenant.id],
      );
      const [nested] = await admin.query(
        "INSERT INTO roles(tenant_id,name) VALUES($1,'Nested role') RETURNING id",
        [tenant.id],
      );
      await admin.query(
        'INSERT INTO role_inclusions(tenant_id,role_id,included_role_id) VALUES($1,$2,$3)',
        [tenant.id, root.id, nested.id],
      );
      for (const source of ['manual', 'assignment-rule']) {
        await admin.query(
          'INSERT INTO role_assignments(tenant_id,identity_id,role_id,source) VALUES($1,$2,$3,$4)',
          [tenant.id, alice.id, root.id, source],
        );
      }
      const auths: Record<string, string> = {};
      for (const name of [
        'Missing',
        'Inactive',
        'Outside',
        'Expired',
        'Future',
        'Direct only',
        'Disabled entitlement',
      ]) {
        const [item] = await admin.query(
          "INSERT INTO authorizations(tenant_id,application_id,external_id,name,kind) VALUES($1,$2,$3,$3,'group') RETURNING id",
          [tenant.id, application.id, name],
        );
        auths[name] = item.id;
      }
      for (const auth of [authorization.id, auths.Missing, auths.Inactive]) {
        await admin.query(
          'INSERT INTO role_authorizations(tenant_id,role_id,authorization_id) VALUES($1,$2,$3)',
          [tenant.id, nested.id, auth],
        );
      }
      await admin.query(
        "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source) VALUES($1,$2,$3,'manual')",
        [tenant.id, alice.id, authorization.id],
      );
      await admin.query(
        "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source,valid_from,valid_until) VALUES($1,$2,$3,'manual',now()-interval '1 day',now()-interval '1 second')",
        [tenant.id, alice.id, auths.Expired],
      );
      await admin.query(
        "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source,valid_from) VALUES($1,$2,$3,'manual',now()+interval '1 day')",
        [tenant.id, alice.id, auths.Future],
      );
      const [inactive] = await admin.query(
        "SELECT id FROM accounts WHERE tenant_id=$1 AND username='alice-admin'",
        [tenant.id],
      );
      for (const auth of [auths.Inactive, auths.Outside, auths.Expired]) {
        await admin.query(
          "INSERT INTO account_authorizations(tenant_id,application_id,account_id,authorization_id,source) VALUES($1,$2,$3,$4,'connector')",
          [tenant.id, application.id, inactive.id, auth],
        );
      }
      await admin.query(
        "INSERT INTO provisioning_operations(tenant_id,identity_id,application_id,action,status,origin) VALUES($1,$2,$3,'reconcile','succeeded',$4)",
        [
          tenant.id,
          alice.id,
          application.id,
          JSON.stringify({ type: 'manual', sourceId: alice.id, reason: 'Test' }),
        ],
      );
      for (const name of ['Direct only', 'Disabled entitlement']) {
        await admin.query(
          "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source) VALUES($1,$2,$3,'manual')",
          [tenant.id, alice.id, auths[name]],
        );
      }
      await admin.query("UPDATE authorizations SET status='inactive' WHERE id=$1", [
        auths['Disabled entitlement'],
      ]);
      const access = await request(`/${alice.id}/access`);
      assert.equal(access.status, 200, JSON.stringify(access.body));
      assert.deepEqual(access.body.summary, {
        desired: 4,
        observed: 1,
        missing: 3,
        unassigned: 2,
        roles: 2,
      });
      const rows = new Map<string, any>(access.body.items.map((item: any) => [item.id, item]));
      assert.equal(rows.get(authorization.id).state, 'observed');
      assert.equal(rows.get(authorization.id).direct, true);
      assert.equal(rows.get(authorization.id).roles.length, 2);
      assert.equal(rows.get(auths.Missing).state, 'missing');
      assert.equal(rows.get(auths.Missing).provisioning.status, 'succeeded');
      assert.equal(rows.get(auths.Missing).provisioning.fulfillment, 'unverified');
      assert.equal(rows.get(auths.Inactive).state, 'inactive');
      assert.equal(rows.get(auths.Outside).state, 'unassigned');
      assert.equal(rows.get(auths.Expired).state, 'unassigned');
      assert.equal(rows.has(auths.Future), false);
      assert.equal(rows.has(auths['Disabled entitlement']), false);
      assert.equal(rows.get(auths['Direct only']).direct, true);
      assert.deepEqual(rows.get(auths['Direct only']).roles, []);
      const roles = await request(`/${alice.id}/access?view=roles`);
      assert.equal(roles.body.total, 2);
      assert.deepEqual(
        roles.body.items.map((r: any) => [r.total, r.observed]),
        [
          [3, 1],
          [3, 1],
        ],
      );
      assert.deepEqual(
        new Set(roles.body.items.map((r: any) => r.source)),
        new Set(['manual', 'assignment-rule']),
      );
      const filtered = await request(`/${alice.id}/access?state=gap&limit=1`);
      assert.equal(filtered.body.total, 3);
      assert.equal(filtered.body.items.length, 1);
      assert.equal(
        (await request(`/${alice.id}/access?state=gap&limit=1&offset=1`)).body.items.length,
        1,
      );
      assert.equal((await request(`/${alice.id}/access?roleId=${root.id}`)).body.total, 3);
      assert.equal((await request(`/${alice.id}/access?search=Directory`)).body.total, 6);
      assert.equal((await request(`/${alice.id}/access?search=%25`)).body.total, 0);
      assert.equal((await request(`/${alice.id}/access?state=desired`)).body.total, 4);
      assert.equal((await request(`/${alice.id}/access?state=unassigned`)).body.total, 2);
      assert.equal((await request(`/${foreign.id}/access`)).status, 404);
      assert.equal((await request(`/${bob.id}/access`)).body.total, 0);
      assert.equal((await request(`/${alice.id}/access?limit=101`)).status, 400);
      assert.deepEqual((await request(`/${bob.id}`)).body.accounts, []);
      assert.deepEqual((await request('/options')).body.applications, [
        { id: application.id, name: 'Directory app' },
      ]);
    } finally {
      await app.close();
      await admin.destroy();
    }
  },
);
