import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { OAuthClients } from '../../src/modules/authentication/oauth.service';

test(
  'MCP OAuth discovery, DCR, PKCE, audience and delegated workflows use real permissions',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.NODE_ENV = 'development';
    const previousOrigin = process.env.APP_ORIGIN;
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createTenant } = await import('../../src/modules/tenants/tenant-create');
    const { createApp } = await import('../../src/main');
    const { AuthService } = await import('../../src/modules/authentication/auth.service');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const app = await createApp();
    const clients: Client[] = [];
    try {
      const tenant = await createTenant(
        admin,
        `MCP OAuth ${randomUUID()}`,
        `${randomUUID()}@example.test`,
        true,
      );
      const [owner] = await admin.query(
        'SELECT id,identity_id FROM users WHERE tenant_id=$1 AND platform_is_admin(tenant_id,id)',
        [tenant.id],
      );
      const [employee] = await admin.query(
        "SELECT id,identity_id FROM users WHERE tenant_id=$1 AND email='employee0001@demo.example.test'",
        [tenant.id],
      );
      assert.ok(employee);
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      process.env.APP_ORIGIN = base;
      const resource = `${base}/mcp/${tenant.id}`;
      const humanToken = async (user: string) =>
        admin.transaction((m) => app.get(AuthService).issue(m, tenant.id, user, 'session'));
      const ownerToken = await humanToken(owner.id);
      const employeeToken = await humanToken(employee.id);
      const post = (path: string, body: unknown, human?: string) =>
        fetch(base + path, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(human ? { 'X-Tenant-Id': tenant.id, Authorization: `Bearer ${human}` } : {}),
          },
          body: JSON.stringify(body),
        });
      const challenge = await fetch(resource, { method: 'POST' });
      assert.equal(challenge.status, 401);
      assert.ok(
        challenge.headers
          .get('www-authenticate')
          ?.includes(`/.well-known/oauth-protected-resource/mcp/${tenant.id}`),
      );
      const prm = (await (
        await fetch(`${base}/.well-known/oauth-protected-resource/mcp/${tenant.id}`)
      ).json()) as any;
      assert.equal(prm.resource, resource);
      assert.deepEqual(prm.authorization_servers, [`${base}/auth/oauth/${tenant.id}`]);
      const invalid = await post(`/auth/oauth/${tenant.id}/register`, {
        redirect_uris: ['https://evil.example/#fragment'],
      });
      assert.equal(invalid.status, 400);
      assert.equal(((await invalid.json()) as any).error, 'invalid_client_metadata');

      async function connect(human: string, impersonating = false) {
        let information: any,
          tokens: any,
          redirect: URL | undefined,
          verifier = '';
        const state = randomUUID();
        const provider: OAuthClientProvider = {
          redirectUrl: 'http://127.0.0.1:34567/callback',
          clientMetadata: {
            client_name: 'Integration MCP',
            redirect_uris: ['http://127.0.0.1:34567/callback'],
            token_endpoint_auth_method: 'none',
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
          },
          state: () => state,
          clientInformation: () => information,
          saveClientInformation: (value) => {
            information = value;
          },
          tokens: () => tokens,
          saveTokens: (value) => {
            tokens = value;
          },
          redirectToAuthorization: (value) => {
            redirect = value;
          },
          saveCodeVerifier: (value) => {
            verifier = value;
          },
          codeVerifier: () => verifier,
        };
        assert.equal(await auth(provider, { serverUrl: resource }), 'REDIRECT');
        assert.ok(information.client_id);
        await admin.query(
          `UPDATE oauth_clients SET registration_expires_at=now()-interval '1 day'
          WHERE tenant_id=$1 AND id=$2`,
          [tenant.id, information.client_id],
        );
        assert.equal(information.client_secret, undefined);
        assert.equal(redirect!.searchParams.get('resource'), resource);
        assert.equal(redirect!.searchParams.get('code_challenge_method'), 'S256');
        redirect!.searchParams.set('prompt', 'consent');
        const start = await fetch(redirect!, { redirect: 'manual' });
        assert.equal(start.status, 302);
        assert.ok(start.headers.get('location')?.includes(`/${tenant.id}/?oauth=`));
        const authorization = Object.fromEntries(redirect!.searchParams);
        const consent = await post('/auth/oauth/authorize', authorization, human);
        assert.equal(consent.status, 201, JSON.stringify(await consent.clone().json()));
        const callback = new URL(((await consent.json()) as any).redirectUri);
        assert.equal(callback.searchParams.get('state'), state);
        const code = callback.searchParams.get('code')!;
        const grant = {
          client_id: information.client_id,
          grant_type: 'authorization_code',
          code,
          redirect_uri: String(provider.redirectUrl),
          code_verifier: verifier,
          resource,
        };
        const wrongVerifier = await post(`/auth/oauth/${tenant.id}/token`, {
          ...grant,
          code_verifier: 'x'.repeat(43),
        });
        assert.equal(wrongVerifier.status, 400);
        const wrongResource = await post(`/auth/oauth/${tenant.id}/token`, {
          ...grant,
          resource: base + '/mcp/' + randomUUID(),
        });
        assert.equal(wrongResource.status, 400);
        assert.equal(
          await auth(provider, { serverUrl: resource, authorizationCode: code }),
          'AUTHORIZED',
        );
        assert.equal(
          (await post(`/auth/oauth/${tenant.id}/token`, grant)).status,
          400,
          'code cannot be replayed',
        );
        assert.equal(
          (
            await fetch(`${base}/api/v1/tenant`, {
              headers: { 'X-Tenant-Id': tenant.id, Authorization: `Bearer ${tokens.access_token}` },
            })
          ).status,
          401,
          'MCP tokens cannot be forwarded to another resource',
        );
        assert.equal(
          (
            await fetch(`${base}/mcp/${randomUUID()}`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${tokens.access_token}` },
            })
          ).status,
          401,
        );
        const original = tokens;
        const refreshBody = {
          client_id: information.client_id,
          grant_type: 'refresh_token',
          resource,
          refresh_token: original.refresh_token,
        };
        if (!impersonating) {
          assert.ok(tokens.refresh_token);
          const wrongAudience = await post(`/auth/oauth/${tenant.id}/token`, {
            ...refreshBody,
            resource: base + '/mcp/' + randomUUID(),
          });
          assert.equal(wrongAudience.status, 400);
          const renewed = await post(`/auth/oauth/${tenant.id}/token`, refreshBody);
          assert.equal(renewed.status, 200, await renewed.clone().text());
          tokens = await renewed.json();
          assert.notEqual(tokens.refresh_token, original.refresh_token);
          assert.notEqual(tokens.access_token, original.access_token);
          assert.equal(
            (
              await fetch(resource, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${tokens.refresh_token}`,
                },
              })
            ).status,
            401,
            'refresh credentials cannot be used as access tokens',
          );
        } else assert.equal(tokens.refresh_token, undefined);
        const client = new Client({ name: 'test', version: '1' });
        clients.push(client);
        await client.connect(
          new StreamableHTTPClientTransport(new URL(resource), { authProvider: provider }),
        );
        return { client, information, tokens, original, refreshBody };
      }
      const ownerConnection = await connect(ownerToken);
      const employeeConnection = await connect(employeeToken);
      const oauth = app.get(OAuthClients);
      const impersonation = await app
        .get(AuthService)
        .impersonate(tenant.id, owner.id, 'Bearer ' + ownerToken, employee.identity_id);
      const impersonated = await connect(impersonation.token, true);
      const session = await app
        .get(AuthService)
        .validateSession(tenant.id, 'Bearer ' + impersonated.tokens.access_token, resource);
      assert.equal(session.userId, employee.id);
      assert.equal(session.impersonatorId, owner.id);
      assert.equal(session.oauthClientId, impersonated.information.client_id);
      await app
        .get(AuthService)
        .stopImpersonation(
          tenant.id,
          employee.id,
          impersonation.token,
          'Bearer ' + impersonation.token,
        );
      await assert.rejects(
        app
          .get(AuthService)
          .validateSession(tenant.id, 'Bearer ' + impersonated.tokens.access_token, resource),
        /Session expired/,
      );

      const abandoned = await oauth.register(tenant.id, {
        redirect_uris: ['https://client.example/callback'],
      });
      await admin.query(
        `UPDATE oauth_clients SET registration_expires_at=now()-interval '1 day'
        WHERE tenant_id=$1 AND id=$2`,
        [tenant.id, abandoned.client_id],
      );
      await oauth.register(tenant.id, { redirect_uris: ['https://client.example/callback'] });
      assert.equal(
        (
          await admin.query('SELECT id FROM oauth_clients WHERE tenant_id=$1 AND id=$2', [
            tenant.id,
            abandoned.client_id,
          ])
        ).length,
        0,
        'expired abandoned registration is reclaimed',
      );
      assert.equal(
        (
          await admin.query(
            'SELECT id FROM oauth_clients WHERE tenant_id=$1 AND id=ANY($2::uuid[])',
            [
              tenant.id,
              [ownerConnection.information.client_id, employeeConnection.information.client_id],
            ],
          )
        ).length,
        2,
        'cleanup preserves live grants',
      );
      const call = async (client: Client, name: string, args: any = {}) => {
        const result = await client.callTool({ name, arguments: args });
        assert.ok(!result.isError, JSON.stringify(result));
        return result.structuredContent as any;
      };
      assert.equal(
        (await call(employeeConnection.client, 'get_my_context')).body.userId,
        employee.id,
      );
      assert.equal((await call(employeeConnection.client, 'get_my_context')).body.isAdmin, false);
      const denied = await employeeConnection.client.callTool({
        name: 'api_request',
        arguments: { method: 'POST', path: '/api/v1/applications', body: { name: 'Unauthorized' } },
      });
      assert.equal(denied.isError, true);
      assert.equal((denied.structuredContent as any).status, 403);
      await call(employeeConnection.client, 'read_api', {
        path: '/api/v1/access-requests/eligible-identities',
      });
      await call(employeeConnection.client, 'read_api', {
        path: '/api/v1/access-requests/catalog-page',
      });
      const catalog = await call(employeeConnection.client, 'read_api', {
        path: '/api/v1/access-requests/catalog-page',
        query: { type: 'role' },
      });
      const target = catalog.body.items[0];
      assert.ok(target);
      const submitted = await call(employeeConnection.client, 'api_request', {
        method: 'POST',
        path: '/api/v1/access-requests',
        body: {
          identityIds: [employee.identity_id],
          targets: [{ targetType: target.targetType, targetId: target.targetId }],
          comment: 'Requesting project access through MCP',
        },
      });
      assert.ok(submitted.body.id);
      await call(employeeConnection.client, 'read_api', {
        path: `/api/v1/access-requests/${submitted.body.id}`,
      });
      const connector = await call(ownerConnection.client, 'read_api', {
        path: '/api/v1/connectors/csv',
      });
      assert.ok(connector.body.configSchema);
      const approvals = await call(ownerConnection.client, 'read_api', {
        path: '/api/v1/access-requests/approvals',
      });
      const queue = await call(ownerConnection.client, 'show_approvals', {});
      // Seeded approvals share a timestamp. Select a visible item rather than assuming
      // the unpaged legacy endpoint uses the queue's ID tie-break and first-page order.
      const pending = queue.data.items[0];
      assert.ok(pending);
      assert.ok(approvals.body.some((item: { id: string }) => item.id === pending.id));
      const id = pending.id;
      await call(ownerConnection.client, 'read_api', {
        path: `/api/v1/access-requests/approvals/${id}`,
      });
      await call(ownerConnection.client, 'read_api', {
        path: `/api/v1/access-requests/approvals/${id}/role`,
      });
      assert.ok(queue.data.items.some((item: { id: string }) => item.id === id));
      const forbiddenDashboard = await employeeConnection.client.callTool({
        name: 'show_dashboard',
        arguments: {},
      });
      assert.equal((forbiddenDashboard.structuredContent as any).status, 403);
      const notAssigned = await employeeConnection.client.callTool({
        name: 'decide_approval',
        arguments: { id, decision: 'approve', comment: 'Not assigned' },
      });
      assert.equal(notAssigned.isError, true);
      await call(ownerConnection.client, 'decide_approval', {
        id,
        decision: 'approve',
        comment: 'Reviewed using MCP',
      });
      const updated = await call(ownerConnection.client, 'show_approvals', {});
      assert.ok(!updated.data.items.some((item: { id: string }) => item.id === id));
      const workgroups = await call(ownerConnection.client, 'api_request', {
        method: 'POST',
        path: '/api/v1/workgroups',
        body: { name: 'MCP governance team', identityIds: [employee.identity_id] },
      });
      assert.ok(workgroups.body.id);
      await call(ownerConnection.client, 'read_api', {
        path: '/api/v1/certification-campaigns',
        query: { scope: 'mine' },
      });
      const connections = (await (
        await fetch(`${base}/api/v1/tenant/mcp/connections`, {
          headers: { 'X-Tenant-Id': tenant.id, Authorization: `Bearer ${employeeToken}` },
        })
      ).json()) as { items: any[] };
      assert.ok(connections.items.some((c) => c.id === employeeConnection.information.client_id));
      await fetch(
        `${base}/api/v1/tenant/mcp/connections/${employeeConnection.information.client_id}`,
        {
          method: 'DELETE',
          headers: { 'X-Tenant-Id': tenant.id, Authorization: `Bearer ${employeeToken}` },
        },
      );
      assert.equal(
        (
          await fetch(resource, {
            method: 'POST',
            headers: { Authorization: `Bearer ${employeeConnection.tokens.access_token}` },
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await post(`/auth/oauth/${tenant.id}/token`, {
            ...employeeConnection.refreshBody,
            refresh_token: employeeConnection.tokens.refresh_token,
          })
        ).status,
        400,
        'disconnect also revokes refresh credentials',
      );
      assert.equal(
        (await call(ownerConnection.client, 'get_my_context')).body.isAdmin,
        true,
        'disconnect only revokes the current user connection',
      );
      const replay = await post(`/auth/oauth/${tenant.id}/token`, ownerConnection.refreshBody);
      assert.equal(replay.status, 400);
      assert.equal(
        (
          await post(`/auth/oauth/${tenant.id}/token`, {
            ...ownerConnection.refreshBody,
            refresh_token: ownerConnection.tokens.refresh_token,
          })
        ).status,
        400,
        'replay revokes the replacement refresh token',
      );
      assert.equal(
        (
          await fetch(resource, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${ownerConnection.tokens.access_token}`,
            },
          })
        ).status,
        401,
        'replay commits revocation of the access token family',
      );
      await oauth.register(tenant.id, { redirect_uris: ['https://client.example/callback'] });
      assert.equal(
        (
          await admin.query('SELECT id FROM oauth_clients WHERE tenant_id=$1 AND id=$2', [
            tenant.id,
            ownerConnection.information.client_id,
          ])
        ).length,
        1,
        'cleanup preserves clients referenced by governance audit evidence',
      );
      await admin.query('SELECT public.assert_fork_schema()');
    } finally {
      for (const client of clients) await client.close();
      await app.close();
      await admin.destroy();
      if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
      else process.env.APP_ORIGIN = previousOrigin;
    }
  },
);
