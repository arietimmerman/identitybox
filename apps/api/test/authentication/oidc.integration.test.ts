import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import 'reflect-metadata';
import { domainFetch } from '../support/api-test-client';

// Run only against a disposable database. Exercise real discovery, PKCE and signed ID tokens.
test(
  'tenant-managed Entra/Okta OIDC login, account linking and isolation',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.NODE_ENV = 'development';
    process.env.OIDC_ALLOW_LOCALHOST = 'true';
    process.env.OIDC_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.APP_ORIGIN = 'https://app.example.test';
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' };
    const codes = new Map<
      string,
      { nonce: string; challenge: string; issuer: string; bad?: boolean }
    >();
    let origin = '';
    const provider = createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      const path = req.url!;
      const kind = path.startsWith('/entra') ? 'entra' : 'okta';
      const issuer = `${origin}/${kind}${kind === 'entra' ? '/v2.0' : ''}`;
      if (path.endsWith('/.well-known/openid-configuration')) {
        res.end(
          JSON.stringify({
            issuer,
            authorization_endpoint: issuer + '/authorize',
            token_endpoint: issuer + '/token',
            jwks_uri: issuer + '/keys',
            response_types_supported: ['code'],
            subject_types_supported: ['public'],
            id_token_signing_alg_values_supported: ['RS256'],
            token_endpoint_auth_methods_supported: [
              kind === 'entra' ? 'client_secret_post' : 'client_secret_basic',
            ],
          }),
        );
      } else if (path.endsWith('/keys')) res.end(JSON.stringify({ keys: [jwk] }));
      else if (path.endsWith('/token')) {
        let body = '';
        for await (const chunk of req) body += chunk;
        const params = new URLSearchParams(body);
        const code = codes.get(params.get('code')!);
        codes.delete(params.get('code')!);
        assert.ok(code);
        assert.equal(
          createHash('sha256').update(params.get('code_verifier')!).digest('base64url'),
          code.challenge,
        );
        assert.equal(
          params.get('redirect_uri'),
          process.env.APP_ORIGIN + `/${tenant}/login/oidc/callback`,
        );
        if (kind === 'entra') {
          assert.equal(params.get('client_id'), 'client');
          assert.equal(params.get('client_secret'), 'secret');
        } else
          assert.equal(
            req.headers.authorization,
            'Basic ' + Buffer.from('client:secret').toString('base64'),
          );
        const now = Math.floor(Date.now() / 1000);
        const input = [
          { alg: 'RS256', kid: 'test' },
          {
            iss: issuer,
            sub: 'subject',
            aud: 'client',
            iat: now,
            exp: now + 300,
            nonce: code.bad ? 'wrong' : code.nonce,
            email: 'admin@example.test',
            email_verified: true,
          },
        ]
          .map((v) => Buffer.from(JSON.stringify(v)).toString('base64url'))
          .join('.');
        res.end(
          JSON.stringify({
            access_token: 'unused',
            token_type: 'Bearer',
            id_token:
              input +
              '.' +
              sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url'),
          }),
        );
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
    await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
    origin = `http://127.0.0.1:${(provider.address() as { port: number }).port}`;
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { TenantContext } = await import('../../src/platform/database/tenant-context');
    const { AuthService } = await import('../../src/modules/authentication/auth.service');
    const { createApp } = await import('../../src/main');
    const admin = await adminSource().initialize();
    let tenant = '',
      other = '';
    let app: Awaited<ReturnType<typeof createApp>> | undefined;
    try {
      await admin.runMigrations({ transaction: 'all' });
      [tenant, other] = await Promise.all(
        ['OIDC test', 'Other OIDC test'].map(
          async (name) =>
            (
              await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
                name + randomUUID(),
              ])
            )[0].id,
        ),
      );
      const [user] = await admin.query(
        'INSERT INTO users(tenant_id,email) VALUES($1,$2) RETURNING id',
        [tenant, 'admin@example.test'],
      );
      const [ordinary] = await admin.query(
        'INSERT INTO users(tenant_id,email) VALUES($1,$2) RETURNING id',
        [tenant, 'ordinary@example.test'],
      );
      await admin.query('SELECT initialize_platform_application($1,$2)', [tenant, user.id]);
      app = await createApp();
      await app.listen(0, '127.0.0.1');
      const auth = app.get(AuthService),
        context = app.get(TenantContext);
      const issue = (id: string) =>
        context.run(tenant, randomUUID(), (m) => auth.issue(m, tenant, id, 'session'));
      const adminToken = await issue(user.id),
        ordinaryToken = await issue(ordinary.id);
      const request = async (
        path: string,
        body?: unknown,
        token?: string,
        selected = tenant,
        method?: string,
      ) => {
        const response = await domainFetch(`${await app!.getUrl()}/api/${path}`, {
          method: method ?? (body === undefined ? 'GET' : 'POST'),
          headers: {
            'Content-Type': 'application/json',
            'X-Tenant-Id': selected,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        return { status: response.status, data: (await response.json()) as any };
      };
      assert.equal((await request('identity-providers', undefined, ordinaryToken)).status, 403);
      assert.equal((await request('identity-providers')).status, 401);
      for (const kind of ['entra', 'okta']) {
        const settings = {
          name: kind,
          issuer: `${origin}/${kind}${kind === 'entra' ? '/v2.0' : ''}`,
          clientId: 'client',
          clientSecret: 'secret',
          authMethod: kind === 'entra' ? 'client_secret_post' : 'client_secret_basic',
          scopes: 'openid profile email',
          enabled: true,
          allowSignup: false,
        };
        const created = await request('identity-providers', settings, adminToken);
        assert.equal(created.status, 201, JSON.stringify(created.data));
        const id = created.data.id;
        assert.equal(created.data.hasSecret, true);
        assert.ok(!JSON.stringify(created.data).includes('ciphertext'));
        assert.equal(created.data.clientSecret, undefined);
        const available = await request('auth/oidc/providers');
        assert.ok(available.data.some((p: any) => p.id === id));
        assert.deepEqual(
          (await request('auth/oidc/providers', undefined, undefined, other)).data,
          [],
        );
        assert.equal((await request(`auth/oidc/${id}/start`, {}, undefined, other)).status, 404);
        const begin = async (link = false) => {
          const response = await request(
            `auth/oidc/${id}/${link ? 'link' : 'start'}`,
            {},
            link ? adminToken : undefined,
          );
          assert.equal(response.status, 201, JSON.stringify(response.data));
          const url = new URL(response.data.authorizationUrl);
          assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
          const code = randomUUID();
          codes.set(code, {
            nonce: url.searchParams.get('nonce')!,
            challenge: url.searchParams.get('code_challenge')!,
            issuer: settings.issuer,
          });
          return { state: response.data.state, browserSecret: response.data.browserSecret, code };
        };
        const unlinked = await begin();
        assert.equal((await request(`auth/oidc/${id}/complete`, unlinked)).status, 403); // Even matching verified email never links automatically.
        const linking = await begin(true);
        assert.equal(
          (await request(`auth/oidc/${id}/complete`, linking, adminToken)).data.linked,
          true,
        );
        assert.equal((await request(`auth/oidc/${id}/complete`, linking, adminToken)).status, 401);
        assert.equal(
          (await request('auth/oidc/accounts', undefined, adminToken)).data.find(
            (p: any) => p.id === id,
          ).linked,
          true,
        );
        const login = await begin();
        assert.equal(
          (await request(`auth/oidc/${id}/complete`, { ...login, browserSecret: 'x'.repeat(43) }))
            .status,
          401,
        );
        const completed = await request(`auth/oidc/${id}/complete`, login);
        assert.equal(completed.status, 201, JSON.stringify(completed.data));
        const session = await request('auth/session', undefined, completed.data.token);
        assert.equal(session.data.userId, user.id);
        assert.equal(
          (await request('auth/session', undefined, completed.data.token, other)).status,
          401,
        );
        const badNonce = await begin();
        codes.get(badNonce.code)!.bad = true;
        assert.equal((await request(`auth/oidc/${id}/complete`, badNonce)).status, 401);
        const stale = await begin();
        const updated = await request(
          `identity-providers/${id}`,
          { ...settings, clientSecret: '', enabled: false },
          adminToken,
          tenant,
          'PUT',
        );
        assert.equal(updated.status, 200, JSON.stringify(updated.data));
        assert.equal((await request(`auth/oidc/${id}/complete`, stale)).status, 401);
        assert.equal((await request(`auth/oidc/${id}/start`, {})).status, 404);
        await request(
          `identity-providers/${id}`,
          { ...settings, allowSignup: true },
          adminToken,
          tenant,
          'PUT',
        );
        await admin.query('DELETE FROM external_identities WHERE tenant_id=$1 AND provider_id=$2', [
          tenant,
          id,
        ]);
        const signup = await request(`auth/oidc/${id}/complete`, await begin());
        assert.equal(signup.status, 201, JSON.stringify(signup.data));
        const newSession = await request('auth/session', undefined, signup.data.token);
        assert.equal(newSession.data.userId, user.id);
        assert.equal(newSession.data.isAdmin, true);
        assert.equal(
          (await request('identity-providers', undefined, signup.data.token)).status,
          200,
        );
        const [audit] = await admin.query(
          "SELECT after_data,actor FROM audit_events WHERE entity_id=$1 AND operation='INSERT'",
          [id],
        );
        assert.equal(audit.actor, user.id);
        assert.equal(audit.after_data.secret_ciphertext, undefined);
        assert.equal(
          (await request(`identity-providers/${id}`, undefined, adminToken, tenant, 'DELETE'))
            .status,
          200,
        );
      }
    } finally {
      await app?.close();
      await admin.destroy();
      provider.closeAllConnections();
      await new Promise<void>((done) => provider.close(() => done()));
    }
  },
);
