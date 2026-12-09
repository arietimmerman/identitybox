import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';

test(
  'OAuth API clients inherit provisioned tag permissions, support human delegation and revoke credentials',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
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
      `OAuth ${randomUUID()}`,
      `${randomUUID()}@example.test`,
    );
    const other = await createTenant(
      admin,
      `Other OAuth ${randomUUID()}`,
      `${randomUUID()}@example.test`,
    );
    const [owner] = await admin.query('SELECT * FROM users WHERE tenant_id=$1', [tenant.id]);
    const change = (sql: string, args: unknown[] = []) =>
      admin.transaction(async (m) => {
        await m.query("SELECT set_config('app.tenant_id',$1,true)", [tenant.id]);
        return m.query(sql, [tenant.id, ...args]);
      });
    const app = await createApp();
    try {
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      const auth = app.get(AuthService);
      const human = await admin.transaction((m) => auth.issue(m, tenant.id, owner.id, 'session'));
      const call = async (
        path: string,
        token?: string,
        body?: unknown,
        method?: string,
        t = tenant.id,
      ) => {
        const response = await fetch(base + path, {
          method: method ?? (body === undefined ? 'GET' : 'POST'),
          headers: {
            'X-Tenant-Id': t,
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        return { status: response.status, body: (await response.json()) as any };
      };
      const config = {
        name: 'API robot',
        enabled: true,
        clientCredentials: true,
        authorizationCode: true,
        redirectUris: ['https://client.example/callback'],
      };
      const created = await call('/api/v1/oauth-clients', human, config);
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const { id, identity_id, clientSecret } = created.body;
      const credentials = {
        client_id: id,
        client_secret: clientSecret,
        grant_type: 'client_credentials',
      };
      assert.equal(
        (await call('/auth/oauth/token', undefined, credentials)).status,
        401,
        'no effective permission before provisioning',
      );
      const [client] = await change(
        'SELECT user_id FROM oauth_clients WHERE tenant_id=$1 AND id=$2',
        [id],
      );
      const [identity] = await change(
        'SELECT kind,owner_identity_id FROM identities WHERE tenant_id=$1 AND id=$2',
        [identity_id],
      );
      assert.equal(identity.kind, 'oauth-client');
      assert.equal(identity.owner_identity_id, owner.identity_id);
      const tag = await call('/api/v1/internal-access/tags', human, { name: 'API scope' });
      const permission = await call('/api/v1/internal-access/permissions', human, {
        name: 'Read tagged identities',
        resource: 'identities',
        scope: 'tag',
        tagId: tag.body[0].id,
      });
      assert.equal(permission.status, 201, JSON.stringify(permission.body));
      await call('/api/v1/internal-access/assignments', human, {
        resource: 'identities',
        objectId: identity_id,
        tagId: tag.body[0].id,
      });
      // Intended access alone must not authorize the client before provisioning.
      await change(
        "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source) VALUES($1,$2,$3,'manual')",
        [identity_id, permission.body.id],
      );
      assert.equal((await call('/auth/oauth/token', undefined, credentials)).status, 401);
      const { PlatformConnector } = await import(
        '../../src/modules/applications/connectors/definitions/platform/connector'
      );
      const { TenantContext } = await import('../../src/platform/database/tenant-context');
      const connector = new PlatformConnector({
        tenant: tenant.id,
        actor: owner.id,
        secret: '',
        database: (work) => app.get(TenantContext).run(tenant.id, undefined, work, owner.id),
      });
      const [entitlement] = await change(
        'SELECT external_id FROM authorizations WHERE tenant_id=$1 AND id=$2',
        [permission.body.id],
      );
      await connector.provision({
        action: 'assign',
        externalId: client.user_id,
        attributes: {},
        entitlementId: entitlement.external_id,
      });
      const issued = await call('/auth/oauth/token', undefined, credentials);
      assert.equal(issued.status, 200, JSON.stringify(issued.body));
      const bearer = issued.body.access_token;
      const directory = await call('/api/v1/internal-access/objects/identities', bearer);
      assert.equal(directory.status, 200);
      assert.deepEqual(
        directory.body.items.map((i: any) => i.id),
        [identity_id],
      );
      assert.equal((await call('/api/v1/oauth-clients', bearer)).status, 403);
      assert.equal(
        (
          await call(
            '/api/v1/internal-access/objects/identities',
            bearer,
            undefined,
            undefined,
            other.id,
          )
        ).status,
        401,
      );
      assert.equal(
        (await call('/auth/development-login', undefined, { email: id + '@oauth.invalid' })).status,
        401,
      );
      const listing = await call('/api/v1/oauth-clients', human);
      assert.equal(JSON.stringify(listing.body).includes(clientSecret), false);
      assert.equal(JSON.stringify(listing.body).includes('secret_hash'), false);
      const verifier = 'v'.repeat(43);
      const authorize = {
        client_id: id,
        response_type: 'code',
        redirect_uri: config.redirectUris[0],
        state: 'roundtrip',
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      };
      assert.equal((await call('/auth/oauth/authorize', bearer, authorize)).status, 403);
      const approved = await call('/auth/oauth/authorize', human, authorize);
      assert.equal(approved.status, 201, JSON.stringify(approved.body));
      const redirect = new URL(approved.body.redirectUri);
      assert.equal(redirect.searchParams.get('state'), 'roundtrip');
      const exchange = {
        ...credentials,
        grant_type: 'authorization_code',
        code: redirect.searchParams.get('code'),
        code_verifier: verifier,
        redirect_uri: config.redirectUris[0],
      };
      assert.equal(
        (await call('/auth/oauth/token', undefined, { ...exchange, code_verifier: 'x'.repeat(43) }))
          .status,
        400,
      );
      const delegated = await call('/auth/oauth/token', undefined, exchange);
      assert.equal(delegated.status, 200);
      const session = await call('/auth/session', delegated.body.access_token);
      assert.equal(session.body.userId, owner.id);
      assert.equal((await call('/auth/oauth/token', undefined, exchange)).status, 400);
      const rotated = await call(`/api/v1/oauth-clients/${id}/rotate-secret`, human, {});
      assert.equal(rotated.status, 201);
      assert.equal((await call('/auth/session', bearer)).status, 401);
      assert.equal((await call('/auth/session', delegated.body.access_token)).status, 401);
      assert.equal((await call('/auth/oauth/token', undefined, credentials)).status, 401);
      await call(`/api/v1/oauth-clients/${id}`, human, { ...config, enabled: false }, 'PUT');
      assert.equal(
        (
          await call('/auth/oauth/token', undefined, {
            ...credentials,
            client_secret: rotated.body.clientSecret,
          })
        ).status,
        401,
      );
      const history = await change(
        "SELECT snapshot FROM object_history WHERE tenant_id=$1 AND entity_type='oauth_clients' AND entity_id=$2",
        [id],
      );
      assert.ok(history.length);
      assert.equal(JSON.stringify(history).includes('secret_hash'), false);
      assert.equal(JSON.stringify(history).includes(clientSecret), false);
    } finally {
      await app.close();
      await admin.destroy();
    }
  },
);
