import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { domainFetch } from '../support/api-test-client';

test(
  'impersonation preserves permissions, attribution, tenant isolation and revocation',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.NODE_ENV = 'development';
    process.env.API_ERROR_LOG_FILE = `/tmp/identitybox-impersonation-${process.pid}.log`;
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createTenant } = await import('../../src/modules/tenants/tenant-create');
    const { createApp } = await import('../../src/main');
    const { AuthService } = await import('../../src/modules/authentication/auth.service');
    const { hashToken } = await import('../../src/modules/authentication/auth.context');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const tenant = await createTenant(
      admin,
      `Impersonation ${randomUUID()}`,
      `${randomUUID()}@example.test`,
    );
    const other = await createTenant(
      admin,
      `Other ${randomUUID()}`,
      `${randomUUID()}@example.test`,
    );
    const [owner] = await admin.query('SELECT * FROM users WHERE tenant_id=$1', [tenant.id]);
    const [foreign] = await admin.query('SELECT identity_id FROM users WHERE tenant_id=$1', [
      other.id,
    ]);
    const change = (sql: string, args: unknown[] = []) =>
      admin.transaction(async (m) => {
        await m.query("SELECT set_config('app.tenant_id',$1,true)", [tenant.id]);
        return m.query(sql, [tenant.id, ...args]);
      });
    const [identity] = await change(
      "INSERT INTO identities(tenant_id,display_name,email) VALUES($1,'Target',$2) RETURNING id",
      [`${randomUUID()}@example.test`],
    );
    const [target] = await change(
      'INSERT INTO users(tenant_id,identity_id,email) VALUES($1,$2,$3) RETURNING id',
      [identity.id, `${randomUUID()}@example.test`],
    );
    await change(
      `INSERT INTO platform_memberships(tenant_id,user_id,permission_id)
    SELECT $1,$2,id FROM platform_permissions WHERE tenant_id=$1 AND capability='platform.login'`,
      [target.id],
    );
    const app = await createApp();
    try {
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      const auth = app.get(AuthService);
      const token = await admin.transaction((m) => auth.issue(m, tenant.id, owner.id, 'session'));
      const readerToken = await admin.transaction((m) =>
        auth.issue(m, tenant.id, target.id, 'session'),
      );
      const call = async (path: string, bearer: string, body?: unknown, tenantId = tenant.id) => {
        const res = await domainFetch(`${base}/api/${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            'X-Tenant-Id': tenantId,
            Authorization: `Bearer ${bearer}`,
            'Content-Type': 'application/json',
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        return { status: res.status, body: (await res.json()) as any };
      };
      assert.equal(
        (await call('auth/impersonation', readerToken, { identityId: owner.identity_id })).status,
        403,
      );
      assert.equal(
        (await call('auth/impersonation', token, { identityId: foreign.identity_id })).status,
        400,
      );
      assert.equal(
        (await call('auth/impersonation', token, { identityId: randomUUID() })).status,
        400,
      );
      const started = await call('auth/impersonation', token, { identityId: identity.id });
      assert.equal(started.status, 201);
      const child = started.body.token;
      const session = await call('auth/session', child);
      assert.equal(session.body.userId, target.id);
      assert.equal(session.body.isAdmin, false);
      assert.equal(session.body.impersonation.impersonatorId, owner.id);
      assert.equal((await call('roles', child, { name: 'Forbidden' })).status, 403);
      assert.equal(
        (await call('auth/impersonation', child, { identityId: owner.identity_id })).status,
        403,
      );
      assert.equal((await call('auth/session', child, undefined, other.id)).status, 401);
      await change(
        `INSERT INTO platform_memberships(tenant_id,user_id,permission_id)
      SELECT $1,$2,id FROM platform_permissions WHERE tenant_id=$1 AND capability='platform.admin'`,
        [target.id],
      );
      const [role, normal] = await Promise.all([
        call('roles', child, { name: `Impersonated ${randomUUID()}` }),
        call('roles', token, { name: `Normal ${randomUUID()}` }),
      ]);
      assert.equal(role.status, 201);
      const [audit] = await admin.query(
        "SELECT actor,impersonator_user_id FROM audit_events WHERE entity_type='roles' AND entity_id=$1",
        [role.body.id],
      );
      assert.equal(audit.actor, target.id);
      assert.equal(audit.impersonator_user_id, owner.id);
      const [normalAudit] = await admin.query(
        "SELECT impersonator_user_id FROM audit_events WHERE entity_type='roles' AND entity_id=$1",
        [normal.body.id],
      );
      assert.equal(normalAudit.impersonator_user_id, null);
      assert.equal((await call('auth/impersonation/stop', token, { token: child })).status, 201);
      assert.equal((await call('auth/session', child)).status, 401);
      const [history] = await admin.query(
        'SELECT * FROM impersonation_sessions WHERE tenant_id=$1',
        [tenant.id],
      );
      assert.ok(history.ended_at);
      assert.equal(history.impersonator_user_id, owner.id);
      const next = (await call('auth/impersonation', token, { identityId: identity.id })).body
        .token;
      await change('UPDATE users SET enabled=false WHERE tenant_id=$1 AND id=$2', [target.id]);
      assert.equal((await call('auth/session', next)).status, 401);
      assert.equal((await call('auth/session', token)).status, 200);
      await change('UPDATE users SET enabled=true WHERE tenant_id=$1 AND id=$2', [target.id]);
      const last = (await call('auth/impersonation', token, { identityId: identity.id })).body
        .token;
      const [adminPermission] = await admin.query(
        "SELECT id FROM platform_permissions WHERE tenant_id=$1 AND capability='platform.admin'",
        [tenant.id],
      );
      await change(
        'DELETE FROM platform_memberships WHERE tenant_id=$1 AND user_id=$2 AND permission_id=$3',
        [owner.id, adminPermission.id],
      );
      assert.equal((await call('auth/session', last)).status, 401);
      await change(
        'INSERT INTO platform_memberships(tenant_id,user_id,permission_id) VALUES($1,$2,$3)',
        [owner.id, adminPermission.id],
      );
      await call('auth/logout', token, {});
      assert.equal((await call('auth/session', last)).status, 401);
      assert.equal(
        (await admin.query('SELECT 1 FROM auth_tokens WHERE hash=$1', [hashToken(last)])).length,
        0,
      );
    } finally {
      await app.close();
      await admin.destroy();
    }
  },
);
