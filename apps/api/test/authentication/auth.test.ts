import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { test } from 'node:test';
import 'reflect-metadata';
import { MailDelivery } from '../../src/platform/mail/mail-delivery';
import { domainFetch } from '../support/api-test-client';

// Point these at a disposable database, never the development/production database.
test(
  'tenant authentication and magic-link lifecycle',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL },
  async (t) => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.NODE_ENV = 'development';
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createApp } = await import('../../src/main');
    const { hashToken } = await import('../../src/modules/authentication/auth.context');
    const admin = await adminSource().initialize();
    let delivered = '';
    t.mock.method(MailDelivery.prototype, 'isConfigured', () => true);
    t.mock.method(
      MailDelivery.prototype,
      'send',
      async (message: Parameters<MailDelivery['send']>[0]) => {
        delivered = message.url ?? '';
      },
    );
    process.env.APP_ORIGIN = 'https://app.example.test';
    const app = await createApp();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const cli = resolve(__dirname, '../../src/cli.ts');
      const email = `${randomUUID()}@example.test`;
      const create = (name: string) =>
        JSON.parse(
          execFileSync(
            process.execPath,
            ['-r', 'ts-node/register', cli, 'tenant:create', name, email],
            { encoding: 'utf8' },
          ),
        );
      const first = create(`Test ${randomUUID()}`);
      const second = create(`Test ${randomUUID()}`);
      const [initial] = await admin.query('SELECT * FROM users WHERE tenant_id=$1', [first.id]);
      assert.equal(initial.email, email);
      assert.throws(() =>
        execFileSync(
          process.execPath,
          ['-r', 'ts-node/register', cli, 'tenant:create', 'Missing email'],
          { stdio: 'pipe' },
        ),
      );
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      const request = async (path: string, tenant = first.id, token?: string, body?: unknown) => {
        const response = await domainFetch(`${base}/api/${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            'X-Tenant-Id': tenant,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            'Content-Type': 'application/json',
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        return { status: response.status, body: (await response.json()) as any };
      };
      assert.equal((await request('roles')).status, 401);
      assert.equal((await request('roles/directory', first.id, 'invalid')).status, 401);
      assert.equal((await request('auth/tenants')).status, 200);
      const login = await request('auth/development-login', first.id, undefined, { email });
      assert.equal(login.status, 201);
      const token = login.body.token;
      assert.equal((await request('auth/session', first.id, token)).status, 200);
      assert.equal((await request('roles/directory', second.id, token)).status, 401);
      const role = await request('roles', first.id, token, { name: 'Administrator' });
      assert.equal(role.status, 201);
      const [audit] = await admin.query('SELECT actor FROM audit_events WHERE entity_id=$1', [
        role.body.id,
      ]);
      assert.equal(audit.actor, initial.id);
      await admin.query(
        "UPDATE auth_tokens SET expires_at=now()-interval '1 second' WHERE hash=$1",
        [hashToken(token)],
      );
      assert.equal((await request('auth/session', first.id, token)).status, 401);
      assert.equal((await request('auth/magic-link', first.id, undefined, { email })).status, 201);
      assert.ok(delivered.startsWith(`https://app.example.test/${first.id}/login#token=`));
      const magic = new URL(delivered).hash.slice('#token='.length);
      assert.equal(
        (await request('auth/consume', second.id, undefined, { token: magic })).status,
        401,
      );
      const results = await Promise.all([
        request('auth/consume', first.id, undefined, { token: magic }),
        request('auth/consume', first.id, undefined, { token: magic }),
      ]);
      assert.deepEqual(results.map((result) => result.status).sort(), [201, 401]);
      const session = results.find((result) => result.status === 201)!.body.token;
      assert.equal((await request('auth/logout', first.id, session, {})).status, 201);
      assert.equal((await request('auth/session', first.id, session)).status, 401);
      // Production denies both development endpoints even with valid input.
      process.env.NODE_ENV = 'production';
      assert.equal((await request('auth/tenants')).status, 404);
      assert.equal(
        (await request('auth/development-login', first.id, undefined, { email })).status,
        404,
      );
      // Expired links cannot create sessions.
      await admin.query(
        "INSERT INTO auth_tokens(hash,tenant_id,user_id,kind,expires_at) VALUES($1,$2,$3,'magic',now()-interval '1 second')",
        [hashToken('x'.repeat(43)), first.id, initial.id],
      );
      assert.equal(
        (await request('auth/consume', first.id, undefined, { token: 'x'.repeat(43) })).status,
        401,
      );
    } finally {
      await app.close();
      await admin.destroy();
    }
  },
);
