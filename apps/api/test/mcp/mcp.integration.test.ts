import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

test(
  'MCP manages applications and roles through real tenant authorization and the shared JSON API',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.NODE_ENV = 'development';
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createApp } = await import('../../src/main');
    const { createTenant } = await import('../../src/modules/tenants/tenant-create');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const app = await createApp();
    const client = new Client({ name: 'integration', version: '1.0.0' });
    try {
      const email = `${randomUUID()}@example.test`;
      const tenant = await createTenant(admin, `MCP ${randomUUID()}`, email, false);
      await app.listen(0, '127.0.0.1');
      const origin = await app.getUrl();
      const login = await fetch(origin + '/auth/development-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': tenant.id },
        body: JSON.stringify({ email }),
      });
      assert.equal(login.status, 201);
      const { token } = (await login.json()) as any;
      const headers = { Authorization: `Bearer ${token}`, 'X-Tenant-Id': tenant.id };
      await client.connect(
        new StreamableHTTPClientTransport(new URL('/mcp', origin), { requestInit: { headers } }),
      );
      const call = async (name: string, args: any) => {
        const result = await client.callTool({ name, arguments: args });
        assert.ok(!result.isError, JSON.stringify(result));
        return result.structuredContent as any;
      };
      const dashboard = await call('show_dashboard', { days: 7 });
      assert.equal(dashboard.data.days, 7);
      for (const name of ['show_approvals', 'show_certifications']) {
        const queue = await call(name, {});
        assert.ok(Array.isArray(queue.data.items));
        assert.equal(queue.data.offset, 0);
      }
      const adHoc = await call('show_query_report', {
        dataset: 'identities',
        columns: ['displayName'],
        limit: 1,
      });
      assert.equal(adHoc.data.items.length, 1);
      const saved = await call('api_request', {
        method: 'POST',
        path: '/api/v1/reports',
        body: {
          name: 'Identity names',
          description: 'Identity names in this workspace',
          visibility: 'private',
          definition: {
            version: 1,
            dataset: 'identities',
            filter: { kind: 'all', children: [] },
            columns: ['displayName'],
            groups: [],
            measures: [],
            order: [],
          },
        },
      });
      const report = await call('show_report', { reportId: saved.body.id, limit: 1 });
      assert.equal(report.data.columns[0].key, 'displayName');
      assert.equal(report.data.items.length, 1);
      const created = await call('api_request', {
        method: 'POST',
        path: '/api/v1/applications',
        body: {
          name: 'MCP CSV',
          status: 'active',
          connectorType: 'csv',
          connectorConfig: {
            delimiter: ',',
            idColumn: 'id',
            usernameColumn: 'id',
            groupsColumn: 'group',
            groupSeparator: ';',
          },
          missingAccountAction: 'keep',
        },
      });
      assert.equal(created.status, 201);
      const application = created.body;
      const read = await fetch(`${origin}/api/v1/applications?id=${application.id}`, { headers });
      assert.equal(read.status, 200);
      assert.equal(((await read.json()) as any).items[0].name, 'MCP CSV');
      const role = await call('api_request', {
        method: 'POST',
        path: '/api/v1/roles',
        body: {
          name: 'MCP role',
          authorizationIds: [],
          includedRoleIds: [],
        },
      });
      const patch = {
        method: 'PUT',
        path: `/api/v1/roles/${role.body.id}`,
        body: {
          name: 'MCP role',
          description: 'Configured over MCP',
          authorizationIds: [],
          includedRoleIds: [],
          version: role.body.version,
        },
      };
      assert.equal((await call('api_request', patch)).body.description, 'Configured over MCP');
      const stale = await client.callTool({ name: 'api_request', arguments: patch });
      assert.equal(stale.isError, true);
      assert.equal((stale.structuredContent as any).status, 409);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `MCP other ${randomUUID()}`,
      ]);
      assert.equal(
        (
          await fetch(origin + '/mcp', {
            method: 'POST',
            headers: { ...headers, 'X-Tenant-Id': other.id, 'Content-Type': 'application/json' },
            body: '{}',
          })
        ).status,
        401,
      );
      await fetch(origin + '/auth/logout', { method: 'POST', headers });
      assert.equal((await fetch(origin + '/mcp', { method: 'POST', headers })).status, 401);
    } finally {
      await client.close();
      await app.close();
      await admin.destroy();
    }
  },
);
