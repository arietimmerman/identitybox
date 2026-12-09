import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { MailDelivery } from '../../src/platform/mail/mail-delivery';

test(
  'manager ownership, single-use login, tenant bootstrap and authoritative self-service',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL },
  async (t) => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.NODE_ENV = 'production';
    process.env.APP_ORIGIN = 'https://app.example.test';
    let delivered = '';
    t.mock.method(MailDelivery.prototype, 'isConfigured', () => true);
    t.mock.method(
      MailDelivery.prototype,
      'send',
      async (message: Parameters<MailDelivery['send']>[0]) => {
        delivered = message.url ?? '';
      },
    );
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createApp } = await import('../../src/main');
    const admin = await adminSource().initialize();
    const app = await createApp();
    try {
      await admin.runMigrations({ transaction: 'all' });
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      const request = async (path: string, token?: string, body?: unknown, tenant?: string) => {
        const res = await fetch(`${base}/${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(tenant ? { 'X-Tenant-Id': tenant } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        return { status: res.status, body: (await res.json()) as any };
      };
      assert.equal((await request('auth/manager/tenants')).status, 401);
      const email = `${randomUUID()}@example.test`;
      assert.equal((await request('auth/manager/magic-link', undefined, { email })).status, 201);
      const magic = new URL(delivered).hash.slice('#manager-token='.length);
      const consumed = await Promise.all([
        request('auth/manager/consume', undefined, { token: magic }),
        request('auth/manager/consume', undefined, { token: magic }),
      ]);
      assert.deepEqual(consumed.map((r) => r.status).sort(), [201, 401]);
      const token = consumed.find((r) => r.status === 201)!.body.token;
      const created = await request('auth/manager/tenants', token, {
        name: `Managed tenant ${randomUUID()}`,
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const tenant = created.body.id;
      assert.equal(
        (await request('auth/manager/tenants', token, { name: 'Invalid', demo: 'true' })).status,
        400,
      );
      assert.equal(
        (
          await request('auth/manager/tenants', undefined, {
            name: 'Unauthorized demo',
            demo: true,
          })
        ).status,
        401,
      );
      const demo = await request('auth/manager/tenants', token, {
        name: `Demo ${randomUUID()}`,
        demo: true,
      });
      assert.equal(demo.status, 201, JSON.stringify(demo.body));
      assert.equal(demo.body.demoData.accounts, 405);
      const [counts] = await admin.query(
        'SELECT count(*)::int AS n FROM identities WHERE tenant_id=$1',
        [demo.body.id],
      );
      assert.equal(counts.n, 201);
      const [targets] = await admin.query(
        "SELECT count(*)::int AS n FROM applications WHERE tenant_id=$1 AND jsonb_array_length(coalesce(provisioning_policy->'attributeSyncPolicies', '[]'::jsonb))>0",
        [demo.body.id],
      );
      assert.equal(targets.n, 2);
      assert.equal(
        (await request(`auth/manager/tenants/${demo.body.id}/open`, token, {})).status,
        201,
      );
      const listed = await request('auth/manager/tenants', token);
      assert.equal(listed.body.length, 2);
      assert.ok(listed.body.some((item: any) => item.id === tenant));
      const entered = await request(`auth/manager/tenants/${tenant}/open`, token, {});
      assert.equal(entered.status, 201);
      const session = await request('auth/session', entered.body.token, undefined, tenant);
      assert.equal(session.status, 200);
      assert.equal(session.body.isAdmin, true);
      assert.equal((await request('auth/session', token, undefined, tenant)).status, 401);
      assert.equal(
        (await request(`auth/manager/tenants/${randomUUID()}/open`, token, {})).status,
        401,
      );
      const { hashToken } = await import('../../src/modules/authentication/auth.context');
      const other = randomBytes(32).toString('base64url');
      const [outsider] = await admin.query(
        'INSERT INTO tenant_managers(email) VALUES($1) RETURNING id',
        [`${randomUUID()}@example.test`],
      );
      await admin.query(
        "INSERT INTO manager_tokens VALUES($1,$2,'session',now()+interval '1 hour')",
        [hashToken(other), outsider.id],
      );
      assert.deepEqual((await request('auth/manager/tenants', other)).body, []);
      assert.equal((await request(`auth/manager/tenants/${tenant}/open`, other, {})).status, 401);
      // Authoritative onboarding grants self-service only, without administration.
      const personEmail = `${randomUUID()}@example.test`;
      const person = await admin.transaction(async (m) => {
        await m.query(
          "SELECT set_config('app.tenant_id',$1,true),set_config('app.actor','test',true)",
          [tenant],
        );
        const [source] = await m.query(
          "INSERT INTO applications(tenant_id,name,connector_type,authoritative_source) VALUES($1,'HR','csv',$2) RETURNING id",
          [tenant, { identityType: 'human' }],
        );
        const [identity] = await m.query(
          "INSERT INTO identities(tenant_id,display_name,email,source,external_id) VALUES($1,'Employee',$2,$3,'employee') RETURNING id",
          [tenant, personEmail, source.id],
        );
        await m.query('SELECT onboard_identity_login($1,$2)', [tenant, identity.id]);
        await m.query('SELECT onboard_identity_login($1,$2)', [tenant, identity.id]);
        return identity.id;
      });
      const sent = await request('auth/magic-link', undefined, { email: personEmail }, tenant);
      assert.equal(sent.status, 201, JSON.stringify(sent.body));
      const tenantMagic = new URL(delivered).hash.slice('#token='.length);
      const login = await request('auth/consume', undefined, { token: tenantMagic }, tenant);
      assert.equal(login.status, 201);
      const employee = await request('auth/session', login.body.token, undefined, tenant);
      assert.equal(employee.status, 200);
      assert.equal(employee.body.isAdmin, false);
      await admin.query("UPDATE identities SET status='inactive' WHERE tenant_id=$1 AND id=$2", [
        tenant,
        person,
      ]);
      assert.equal(
        (await request('auth/session', login.body.token, undefined, tenant)).status,
        401,
      );
      await assert.rejects(
        admin.query('UPDATE users SET enabled=false WHERE tenant_id=$1 AND id=$2', [
          tenant,
          created.body.user_id,
        ]),
        /At least one active platform administrator/,
      );
      assert.equal((await request('auth/manager/logout', token, {})).status, 201);
      assert.equal((await request('auth/manager/session', token)).status, 401);
    } finally {
      await app.close();
      await admin.destroy();
    }
  },
);
