import { EntraConnectionError } from '../../src/modules/applications/connectors/definitions/entra/connection-error';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ForbiddenException, Module, UnauthorizedException } from '@nestjs/common';
import { NestFactory, ModuleRef } from '@nestjs/core';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../../src/interfaces/mcp/mcp-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { McpApi } from '../../src/interfaces/mcp/mcp-api.service';
import { McpController, validateMcpOrigin } from '../../src/interfaces/mcp/mcp.controller';
import { AuthService } from '../../src/modules/authentication/auth.service';
import { AuthGuard } from '../../src/modules/authentication/auth.guard';
test('MCP rejects untrusted browser Origins', () => {
  assert.doesNotThrow(() => validateMcpOrigin(undefined));
  assert.throws(() => validateMcpOrigin('https://untrusted.invalid'), ForbiddenException);
  assert.throws(() => validateMcpOrigin('null'), ForbiddenException);
});

test('official MCP client initializes, discovers and calls tools over authenticated Streamable HTTP', async () => {
  const previousLog = process.env.API_ERROR_LOG_FILE;
  const logFile = join(tmpdir(), `identitybox-mcp-entra-${randomUUID()}.log`);
  process.env.API_ERROR_LOG_FILE = logFile;
  const calls: any[] = [];
  const tenant = randomUUID(),
    actor = randomUUID();
  const api = new McpApi({
    discover: () => ({ items: [], total: 0 }),
    execute: async (...args: any[]) => {
      calls.push(args);
      if (args[1] === '/api/v1/applications/entra/test-connection')
        throw new EntraConnectionError('authentication', 400, [70021]);
      if (args[1] === '/api/v1/applications/internal/test-connection')
        throw new Error('SECRET-INTERNAL');
      if (args[1] === '/api/v1/applications') throw new ForbiddenException('Missing permission');
      return { items: [], total: 0 };
    },
  } as any);
  @Module({
    controllers: [McpController],
    providers: [
      { provide: McpApi, useValue: api },
      AuthGuard,
      { provide: DataSource, useValue: { query: async () => [] } },
      {
        provide: AuthService,
        useValue: {
          validateSession: async (t: string, auth: string) => {
            if (t !== tenant || auth !== 'Bearer valid') throw new UnauthorizedException();
            return { userId: actor };
          },
        },
      },
    ],
  })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  const url = new URL('/mcp', await app.getUrl());
  const headers = { Authorization: 'Bearer valid', 'X-Tenant-Id': tenant };
  const client = new Client({ name: 'test', version: '1.0.0' });
  try {
    assert.equal(
      (await fetch(url, { method: 'POST', headers: { 'X-Tenant-Id': tenant } })).status,
      401,
    );
    assert.equal(
      (
        await fetch(url, {
          method: 'POST',
          headers: { ...headers, Origin: 'https://evil.invalid' },
        })
      ).status,
      403,
    );
    assert.equal((await fetch(url, { headers })).status, 405);
    assert.equal((await fetch(url, { method: 'DELETE', headers })).status, 405);
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
    const tools = await client.listTools();
    assert.deepEqual(
      tools.tools.map((t) => t.name),
      [
        'get_my_context',
        'workflow_guide',
        'read_api',
        'discover_api',
        'api_request',
        'show_approvals',
        'show_certifications',
        'show_dashboard',
        'show_report',
        'show_query_report',
        'decide_approval',
        'decide_certification',
      ],
    );
    const resource = (await client.listResources()).resources[0];
    const view = tools.tools.find((t) => t.name === 'show_dashboard')!;
    assert.equal((view._meta?.ui as any).resourceUri, resource.uri);
    assert.deepEqual(tools.tools.find((t) => t.name === 'decide_approval')?._meta?.ui, {
      visibility: ['app'],
    });
    const html = (await client.readResource({ uri: resource.uri })).contents[0];
    assert.equal(html.mimeType, 'text/html;profile=mcp-app');
    assert.ok('text' in html);
    assert.match(html.text, /<script>/);
    await assert.rejects(client.readResource({ uri: 'ui://limosa-identity/unknown' }));
    const guideTool = tools.tools.find((t) => t.name === 'workflow_guide')!;
    assert.ok(
      (guideTool.inputSchema as any).properties.task.enum.includes('configure-access-workflows'),
    );
    const guide = await client.callTool({
      name: 'workflow_guide',
      arguments: { task: 'configure-access-workflows' },
    });
    assert.equal(guide.isError, undefined);
    const guidance = guide.structuredContent as any;
    assert.equal(guidance.example.path, '/api/v1/access-request-admin/workflow-test');
    assert.equal(guidance.example.body.forms.context.sensitive, false);
    assert.match(guidance.steps.join(' '), /\{\{forms.context.reason\}\}/);
    assert.match(guidance.steps.join(' '), /Only earlier form steps/);
    const result = await client.callTool({
      name: 'api_request',
      arguments: { method: 'GET', path: '/api/v1/roles/directory', query: { offset: 0 } },
    });
    assert.equal(result.isError, undefined);
    assert.equal(calls[0][4].headers['x-tenant-id'], tenant);
    assert.equal(calls[0][4].userId, actor);
    assert.deepEqual(calls[0][2], { offset: '0' });
    const denied = await client.callTool({
      name: 'api_request',
      arguments: { method: 'GET', path: '/api/v1/applications' },
    });
    assert.equal(denied.isError, true);
    assert.equal((denied.structuredContent as any).status, 403);
    const invalid = await client.callTool({
      name: 'api_request',
      arguments: { method: 'GET', path: '../auth' },
    });
    assert.equal(invalid.isError, true);
    const failed = await client.callTool({
      name: 'api_request',
      arguments: { method: 'POST', path: '/api/v1/applications/entra/test-connection', body: {} },
    });
    assert.equal(failed.isError, true);
    const diagnostic = failed.structuredContent as any;
    assert.equal(diagnostic.status, 502);
    assert.equal(diagnostic.detail.code, 'ENTRA_AUTHENTICATION_FAILED');
    assert.equal(diagnostic.detail.phase, 'authentication');
    assert.deepEqual(diagnostic.detail.entraErrorCodes, [70021]);
    assert.match(diagnostic.requestId, /^[0-9a-f-]{36}$/);
    assert.deepEqual(JSON.parse((failed.content as any)[0].text), diagnostic);
    const internal = await client.callTool({
      name: 'api_request',
      arguments: {
        method: 'POST',
        path: '/api/v1/applications/internal/test-connection',
        body: {},
      },
    });
    assert.equal((internal.structuredContent as any).detail, 'Internal server error');
    assert.ok(!JSON.stringify(internal).includes('SECRET-INTERNAL'));
    const dashboard = await client.callTool({ name: 'show_dashboard', arguments: { days: 30 } });
    assert.equal((dashboard.structuredContent as any).view, 'show_dashboard');
    assert.equal(calls.at(-1)[1], '/api/v1/administration-dashboard');
    assert.deepEqual(calls.at(-1)[2], { days: '30' });
    const review = {
      id: randomUUID(),
      campaignId: randomUUID(),
      version: 3,
      decision: 'keep',
      comment: 'Still required',
    };
    const saved = await client.callTool({ name: 'decide_certification', arguments: review });
    assert.equal(saved.isError, undefined);
    assert.deepEqual(calls.at(-1).slice(0, 4), [
      'POST',
      '/api/v1/certification-campaigns/' + review.campaignId + '/items/' + review.id + '/decision',
      {},
      { version: 3, decision: 'keep', comment: 'Still required' },
    ]);
    assert.equal(calls.at(-1)[4].userId, actor);
    const before = calls.length;
    assert.equal(
      (
        await client.callTool({
          name: 'decide_certification',
          arguments: { ...review, version: 0 },
        })
      ).isError,
      true,
    );
    assert.equal(calls.length, before);
    const catalog = await client.callTool({ name: 'discover_api', arguments: {} });
    assert.equal(catalog.isError, undefined);
  } finally {
    await client.close();
    await app.close();
    if (previousLog === undefined) delete process.env.API_ERROR_LOG_FILE;
    else process.env.API_ERROR_LOG_FILE = previousLog;
    await rm(logFile, { force: true });
  }
});

test('MCP initialization advertises the existing public brand icon from APP_ORIGIN', async () => {
  const previousOrigin = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = 'https://identitybox.example';
  const server = createMcpServer({} as McpApi, {} as any);
  const client = new Client({ name: 'branding-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    assert.deepEqual(client.getServerVersion(), {
      name: 'identitybox',
      title: 'Identitybox',
      version: '1.0.0',
      websiteUrl: 'https://identitybox.example',
      icons: [
        {
          src: 'https://identitybox.example/brand/identitybox.svg',
          mimeType: 'image/svg+xml',
          sizes: ['any'],
        },
      ],
    });
  } finally {
    await client.close();
    await server.close();
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
  }
});
