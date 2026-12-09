import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import path from 'node:path';
import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

test(
  'public MCP onboards a new manager through magic link, binds consent to a workspace, and preserves OAuth isolation',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    const saved = { ...process.env };
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.NODE_ENV = 'development';
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createApp } = await import('../../src/main');
    const { MailDelivery } = await import('../../src/platform/mail/mail-delivery');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const app = await createApp();
    const clients: Client[] = [];
    const tenantIds: string[] = [];
    try {
      if (process.env.MCP_BROWSER_TEST)
        app.use(express.static(path.resolve(__dirname, '../../../web/dist')));
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      process.env.APP_ORIGIN = base;
      const resource = `${base}/mcp`;
      async function post(
        path: string,
        body: unknown,
        token?: string,
        headers: Record<string, string> = {},
      ) {
        return fetch(base + path, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...headers,
          },
          body: JSON.stringify(body),
        });
      }
      const unauth = await post('/mcp', {});
      assert.equal(unauth.status, 401);
      assert.ok(
        unauth.headers
          .get('www-authenticate')
          ?.includes('/.well-known/oauth-protected-resource/mcp'),
      );
      const discovery = await (
        await fetch(base + '/.well-known/oauth-protected-resource/mcp')
      ).json();
      assert.equal(discovery.resource, resource);
      assert.deepEqual(discovery.authorization_servers, [base + '/auth/mcp']);
      const issuer = await (
        await fetch(base + '/.well-known/oauth-authorization-server/auth/mcp')
      ).json();
      assert.equal(issuer.registration_endpoint, base + '/auth/mcp/register');
      const registration = await post('/auth/mcp/register', {
        client_name: 'Onboarding test',
        redirect_uris: ['https://client.example.test/callback'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
      });
      assert.equal(registration.status, 201);
      const registered = await registration.json();
      const verifier = randomBytes(32).toString('base64url');
      const request = {
        client_id: registered.client_id,
        redirect_uri: 'https://client.example.test/callback',
        response_type: 'code',
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        resource,
        state: 'preserve-state',
      };
      const start = await fetch(base + '/auth/mcp/authorize?' + new URLSearchParams(request), {
        redirect: 'manual',
      });
      assert.equal(start.status, 302);
      assert.deepEqual(
        JSON.parse(new URL(start.headers.get('location')!).searchParams.get('mcp')!),
        request,
      );
      let emailUrl = '';
      const mail = app.get(MailDelivery);
      mail.isConfigured = () => true;
      mail.send = async (message) => {
        emailUrl = message.url!;
        return undefined as never;
      };
      const email = `public-mcp-${randomUUID()}@example.test`;
      const magic = await post('/auth/manager/magic-link', { email, mcp: request });
      assert.equal(magic.status, 201);
      const link = new URL(emailUrl);
      assert.deepEqual(JSON.parse(link.searchParams.get('mcp')!), request);
      const consume = await post('/auth/manager/consume', {
        token: new URLSearchParams(link.hash.slice(1)).get('manager-token'),
      });
      assert.equal(consume.status, 201);
      const manager = (await consume.json()).token;
      async function newTenant() {
        const r = await post(
          '/auth/manager/tenants',
          { name: `MCP onboarding ${randomUUID()}` },
          manager,
        );
        assert.equal(r.status, 201);
        const tenant = await r.json();
        tenantIds.push(tenant.id);
        return tenant.id;
      }
      const tenant = await newTenant();
      const other = await newTenant();
      assert.equal(
        (
          await post(
            '/auth/manager/mcp/authorize',
            { ...request, tenantId: tenant, consent: false },
            manager,
          )
        ).status,
        400,
      );
      const outsider = (
        await (
          await post('/auth/manager/development-login', {
            email: `outsider-${randomUUID()}@example.test`,
          })
        ).json()
      ).token;
      assert.equal(
        (
          await post(
            '/auth/manager/mcp/authorize',
            { ...request, tenantId: tenant, consent: true },
            outsider,
          )
        ).status,
        401,
      );
      async function consent(id: string) {
        const r = await post(
          '/auth/manager/mcp/authorize',
          { ...request, tenantId: id, consent: true },
          manager,
        );
        assert.equal(r.status, 201);
        const url = new URL((await r.json()).redirectUri);
        assert.equal(url.searchParams.get('state'), request.state);
        return url.searchParams.get('code')!;
      }
      const code = await consent(tenant);
      const tokenRequest = {
        grant_type: 'authorization_code',
        client_id: request.client_id,
        resource,
        redirect_uri: request.redirect_uri,
        code,
        code_verifier: verifier,
      };
      assert.equal(
        (await post('/auth/mcp/token', { ...tokenRequest, code_verifier: 'x'.repeat(43) })).status,
        400,
      );
      const exchanged = await post('/auth/mcp/token', tokenRequest);
      assert.equal(exchanged.status, 200);
      const tokens = await exchanged.json();
      assert.equal((await post('/auth/mcp/token', tokenRequest)).status, 400);
      const client = new Client({ name: 'public-mcp-test', version: '1.0' });
      clients.push(client);
      await client.connect(
        new StreamableHTTPClientTransport(new URL(resource), {
          requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
        }),
      );
      const result = await client.callTool({ name: 'get_my_context', arguments: {} });
      assert.notEqual(result.isError, true);
      // Execute a real management operation, whose guards revalidate the same public MCP credential.
      const inventory = await client.callTool({
        name: 'api_request',
        arguments: { method: 'GET', path: '/api/v1/identities', query: {} },
      });
      assert.notEqual(inventory.isError, true);
      assert.equal((await post('/mcp/' + tenant, {}, tokens.access_token)).status, 401);
      assert.equal(
        (
          await fetch(base + '/api/v1/identities', {
            headers: { Authorization: `Bearer ${tokens.access_token}`, 'X-Tenant-Id': tenant },
          })
        ).status,
        401,
      );
      assert.equal(
        (await post('/mcp', {}, tokens.access_token.replace(tenant, other))).status,
        401,
      );
      assert.equal(
        (await post('/mcp', {}, tokens.access_token, { 'X-Tenant-Id': other })).status,
        401,
      );
      const otherCode = await consent(other);
      const otherTokens = await post('/auth/mcp/token', { ...tokenRequest, code: otherCode });
      assert.equal(otherTokens.status, 200);
      assert.ok((await otherTokens.json()).access_token.startsWith(other + '.'));
      const refresh = {
        grant_type: 'refresh_token',
        client_id: request.client_id,
        resource,
        refresh_token: tokens.refresh_token,
      };
      const refreshed = await post('/auth/mcp/token', refresh);
      assert.equal(refreshed.status, 200);
      const rotated = await refreshed.json();
      assert.notEqual(rotated.refresh_token, tokens.refresh_token);
      assert.equal((await post('/auth/mcp/token', refresh)).status, 400);
      assert.equal((await post('/mcp', {}, rotated.access_token)).status, 401);
      // One global registration can be confidential, too; secrets are never sent to the browser.
      const confidential = await (
        await post('/auth/mcp/register', { redirect_uris: [request.redirect_uri] })
      ).json();
      const consentResponse = await post(
        '/auth/manager/mcp/authorize',
        { ...request, client_id: confidential.client_id, tenantId: tenant, consent: true },
        manager,
      );
      assert.equal(consentResponse.status, 201);
      const confidentialCode = new URL((await consentResponse.json()).redirectUri).searchParams.get(
        'code',
      );
      const confidentialExchange = await post(
        '/auth/mcp/token',
        { ...tokenRequest, client_id: confidential.client_id, code: confidentialCode },
        undefined,
        {
          Authorization:
            'Basic ' +
            Buffer.from(confidential.client_id + ':' + confidential.client_secret).toString(
              'base64',
            ),
        },
      );
      assert.equal(confidentialExchange.status, 200);
      const confidentialToken = (await confidentialExchange.json()).access_token;
      const human = await (await post(`/auth/manager/tenants/${tenant}/open`, {}, manager)).json();
      const humanHeaders = { Authorization: `Bearer ${human.token}`, 'X-Tenant-Id': tenant };
      const connections = await (
        await fetch(base + '/api/v1/tenant/mcp/connections', { headers: humanHeaders })
      ).json();
      const active = connections.items.find((item: { name: string }) => item.name === 'MCP client');
      assert.ok(active, 'common-URL grants must appear in the workspace connection list');
      assert.equal(
        (
          await fetch(base + '/api/v1/tenant/mcp/connections/' + active.id, {
            method: 'DELETE',
            headers: humanHeaders,
          })
        ).status,
        200,
      );
      assert.equal((await post('/mcp', {}, confidentialToken)).status, 401);
      await admin.query('SELECT public.assert_fork_schema()');
      let sdkClient: any,
        sdkTokens: any,
        sdkRedirect: URL | undefined,
        sdkVerifier = '';
      const provider: OAuthClientProvider = {
        redirectUrl: request.redirect_uri,
        clientMetadata: {
          client_name: 'SDK onboarding',
          redirect_uris: [request.redirect_uri],
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
        },
        state: () => 'sdk-state',
        clientInformation: () => sdkClient,
        saveClientInformation: (value) => {
          sdkClient = value;
        },
        tokens: () => sdkTokens,
        saveTokens: (value) => {
          sdkTokens = value;
        },
        redirectToAuthorization: (value) => {
          sdkRedirect = value;
        },
        saveCodeVerifier: (value) => {
          sdkVerifier = value;
        },
        codeVerifier: () => sdkVerifier,
      };
      assert.equal(await auth(provider, { serverUrl: resource }), 'REDIRECT');
      const sdkStart = await fetch(sdkRedirect!, { redirect: 'manual' });
      assert.equal(sdkStart.status, 302);
      const sdkRequest = JSON.parse(
        new URL(sdkStart.headers.get('location')!).searchParams.get('mcp')!,
      );
      const sdkConsent = await post(
        '/auth/manager/mcp/authorize',
        { ...sdkRequest, tenantId: tenant, consent: true },
        manager,
      );
      assert.equal(sdkConsent.status, 201);
      const sdkCode = new URL((await sdkConsent.json()).redirectUri).searchParams.get('code')!;
      assert.equal(
        await auth(provider, { serverUrl: resource, authorizationCode: sdkCode }),
        'AUTHORIZED',
      );
      assert.ok(sdkTokens.access_token.startsWith(tenant + '.'));
      // Keep disabled public bindings when cleaning abandoned tenant registrations.
      await admin.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.actor', 'test:public-mcp', true)");
        await tx.query(
          "UPDATE oauth_clients SET enabled=false, registration_expires_at=now()-interval '2 days' WHERE tenant_id=$1 AND public_mcp_client_id=$2",
          [tenant, registered.client_id],
        );
      });
      const { OAuthClients } = await import('../../src/modules/authentication/oauth.service');
      await app.get(OAuthClients).register(tenant, {
        redirect_uris: [request.redirect_uri],
        token_endpoint_auth_method: 'none',
      });
      const denied = await post(
        '/auth/manager/mcp/authorize',
        { ...request, tenantId: tenant, consent: true },
        manager,
      );
      assert.equal(denied.status, 400);

      if (process.env.MCP_BROWSER_TEST) {
        const { chromium } = await import('playwright');
        const browser = await chromium.launch({ headless: true });
        try {
          const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
          const page = await context.newPage();
          await page.goto(base + '/auth/mcp/authorize?' + new URLSearchParams(request));
          await page.getByLabel('Email address').fill('johndoe@example.com');
          await page.getByRole('button', { name: 'Send magic link instead', exact: true }).click();
          await page.getByRole('status').filter({ hasText: 'login link has been sent' }).waitFor();
          const newTab = await context.newPage();
          await newTab.route('https://client.example.test/**', (route) =>
            route.fulfill({ body: 'Connected to the test assistant.' }),
          );
          await newTab.goto(emailUrl);
          await newTab.getByText('Signed in as johndoe@example.com').waitFor();
          await newTab.getByLabel('Tenant name', { exact: true }).fill('John Doe — AI onboarding');
          await newTab.getByRole('button', { name: 'Create tenant', exact: true }).click();
          await newTab.getByRole('button', { name: 'Approve & connect', exact: true }).waitFor();
          await newTab.screenshot({ path: '/tmp/public-mcp-consent.png', fullPage: true });
          await newTab.getByRole('button', { name: 'Approve & connect', exact: true }).click();
          await newTab.waitForURL('https://client.example.test/**');
          assert.equal(new URL(newTab.url()).searchParams.get('state'), request.state);
          assert.ok(new URL(newTab.url()).searchParams.get('code'));
          console.log(
            'Browser: new-tab magic link, new workspace, explicit consent and assistant callback passed.',
          );
        } finally {
          await browser.close();
        }
      }
    } finally {
      await Promise.all(clients.map((c) => c.close().catch(() => {})));
      await app.close();
      await admin.destroy();
      process.env = saved;
    }
  },
);
