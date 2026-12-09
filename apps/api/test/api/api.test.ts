import { DataSource } from 'typeorm';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Module, ForbiddenException } from '@nestjs/common';
import { ModuleRef, NestFactory } from '@nestjs/core';
import { DomainInvoker } from '../../src/interfaces/api/domain-invoker.service';
import { ManagementApi } from '../../src/interfaces/api/api.service';
import { ApiController } from '../../src/interfaces/api/api.controller';
import { ErrorLoggingFilter } from '../../src/interfaces/http/api-exception.filter';
import { AuthGuard } from '../../src/modules/authentication/auth.guard';
import { AuthService } from '../../src/modules/authentication/auth.service';
import { Identities } from '../../src/modules/identities/identities.service';
import { identityOperations } from '../../src/contracts/identities';
import { callOperation } from '../../src/contracts/operation';
import { RolesController } from '../../src/modules/roles/roles.operations';
import { createApiClient } from '../../src/contracts/api-client';
import { McpApi } from '../../src/interfaces/mcp/mcp-api.service';
import { randomUUID } from 'node:crypto';

const tenant = randomUUID(),
  userId = randomUUID();
const request = { headers: { 'x-tenant-id': tenant }, userId } as any;

test('catalog is bounded, unique, native JSON and covers each registered operation', () => {
  const invoker = new DomainInvoker({} as ModuleRef),
    api = new ManagementApi(invoker);
  let total = 0;
  for (let offset = 0; offset < invoker.bindings.length; offset += 50)
    total += api.discover({ offset }).items.length;
  assert.equal(total, invoker.bindings.length);
  const create = api.discover({ operationId: 'post/applications' }).items[0];
  assert.equal(create.path, '/api/v1/applications');
  assert.equal((create.inputSchema as any).properties.connectorConfig.type, 'object');
  assert.ok(api.discover({ search: 'refresh' }).items.length);
  const identity = api.discover({ operationId: 'post/identities' }).items[0];
  assert.ok(
    (identity.inputSchema as any).properties.ownerIdentityId.anyOf.some(
      (s: any) => s.type === 'string',
    ),
  );
  const list = api.discover({ operationId: 'get/identities' }).items[0];
  assert.equal((list.querySchema as any).properties.offset.default, 0);
  assert.ok(!((list.querySchema as any).required ?? []).includes('offset'));
  assert.throws(() => api.discover({ limit: 201 }));
});

test('real HTTP, UI client and MCP invoke the same validated and authorized handler', async () => {
  let denied = false;
  const calls: any[][] = [];
  const handler = new RolesController({
    save: async (...args: any[]) => {
      calls.push(args);
      return { id: 'role', ...args[2] };
    },
  } as any);
  const modules = {
    get: (type: any) =>
      type === RolesController
        ? handler
        : type === Identities
          ? {
              save: async (...args: any[]) => {
                calls.push(args);
                return { id: 'identity', ...args[2] };
              },
            }
          : {
              canActivate: () => {
                if (denied) throw new ForbiddenException();
                return true;
              },
            },
  } as ModuleRef;
  const invoker = new DomainInvoker(modules),
    api = new ManagementApi(invoker),
    mcp = new McpApi(api);
  @Module({
    controllers: [ApiController],
    providers: [
      { provide: ManagementApi, useValue: api },
      AuthGuard,
      { provide: DataSource, useValue: { query: async () => [] } },
      { provide: AuthService, useValue: { validateSession: async () => ({ userId }) } },
    ],
  })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false });
  app.useGlobalFilters(new ErrorLoggingFilter());
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const headers = { 'X-Tenant-Id': tenant, 'Content-Type': 'application/json' };
  const ui = createApiClient(
    async <T>(path: string, body?: unknown, method?: string): Promise<T> => {
      const response = await fetch(origin + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok)
        throw Object.assign(new Error(JSON.stringify(data)), { status: response.status });
      return data as T;
    },
  );
  try {
    const body = { name: 'Engineering', authorizationIds: [], includedRoleIds: [] };
    const http = await ui('roles', body);
    const agent = await mcp.request({ method: 'POST', path: '/api/v1/roles', body }, request);
    assert.deepEqual(http, JSON.parse(JSON.stringify(agent.body)));
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], calls[1]);
    await assert.rejects(ui('roles', { ...body, unexpected: true }), (e: any) => e.status === 400);
    await assert.rejects(
      mcp.request(
        { method: 'POST', path: '/api/v1/roles', body: { ...body, unexpected: true } },
        request,
      ),
    );
    await assert.rejects(api.execute('GET', '/api/v1/roles/not-a-uuid', {}, undefined, request));
    await assert.rejects(
      api.execute('GET', '/api/v1/roles/directory', { typo: 'x' }, undefined, request),
    );
    assert.equal((await fetch(origin + '/scim/v2/Roles', { headers })).status, 404);
    assert.equal((await fetch(origin + '/api/roles', { headers })).status, 404);
    const identityBody = { displayName: 'Alex' };
    const identityHttp = await callOperation(ui, identityOperations.create, {
      params: {},
      query: {},
      body: identityBody,
    });
    const identityAgent = await mcp.request(
      { method: 'POST', path: '/api/v1/identities', body: identityBody },
      request,
    );
    assert.deepEqual(identityHttp, identityAgent.body);
    assert.deepEqual(calls[2], calls[3]);
    assert.deepEqual(calls[2].slice(0, 2), [tenant, userId]);
    await assert.rejects(
      ui('identities', { ...identityBody, unexpected: true }),
      (e: any) => e.status === 400,
    );
    await assert.rejects(
      mcp.request(
        { method: 'POST', path: '/api/v1/identities', body: { ...identityBody, unexpected: true } },
        request,
      ),
    );
    denied = true;
    await assert.rejects(ui('roles', body), (e: any) => e.status === 403);
    await assert.rejects(
      mcp.request({ method: 'POST', path: '/api/v1/roles', body }, request),
      ForbiddenException,
    );
    await assert.rejects(ui('identities', identityBody), (e: any) => e.status === 403);
    await assert.rejects(
      mcp.request({ method: 'POST', path: '/api/v1/identities', body: identityBody }, request),
      ForbiddenException,
    );
    assert.equal(calls.length, 4);
  } finally {
    await app.close();
  }
});

test('identity writes retain lifecycle, attribute, ownership and stale-version validation', async () => {
  const { Identities } = await import('../../src/modules/identities/identities.service');
  let saved = 0;
  const existing = {
    id: randomUUID(),
    tenantId: tenant,
    version: 3,
    displayName: 'Alex',
    kind: 'human',
    status: 'active',
    attributes: {},
  };
  const manager = {
    findOne: async () => ({ ...existing }),
    findOneBy: async () => ({ statuses: ['active', 'inactive'], requireOwner: false }),
    findBy: async () => [],
    create: (_: unknown, value: any) => value,
    save: async (_: unknown, value: any) => {
      saved++;
      return value;
    },
  };
  const service = new Identities({
    run: async (t: string, _: string, work: any, actor: string) => {
      assert.equal(t, tenant);
      assert.equal(actor, userId);
      return work(manager);
    },
  } as any);
  await assert.rejects(
    service.save(tenant, userId, { displayName: 'Alex', version: 2 }, existing.id),
    /changed/,
  );
  await assert.rejects(
    service.save(tenant, userId, { displayName: 'Alex', status: 'unknown' }),
    /lifecycle/,
  );
  await assert.rejects(
    service.save(tenant, userId, { displayName: 'Alex', attributes: { unknown: true } }),
    /Unknown identity attribute/,
  );
  await assert.rejects(
    service.save(tenant, userId, {
      displayName: 'Alex',
      ownerIdentityId: randomUUID(),
      ownerWorkgroupId: randomUUID(),
    }),
    /Choose a person/,
  );
  const value = await service.save(
    tenant,
    userId,
    { displayName: 'Alex updated', version: 3 },
    existing.id,
  );
  assert.equal(value.displayName, 'Alex updated');
  assert.equal(value.version, 3);
  assert.equal(saved, 1);
});
