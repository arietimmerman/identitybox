import { EntraFederationOperations } from '../../src/modules/applications/connectors/definitions/entra/federation.operations';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../../src/interfaces/mcp/mcp-server';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import * as connectorNetwork from '../../src/platform/security/connector-network';
import { generateKeyPairSync } from 'node:crypto';
import { BadGatewayException, ForbiddenException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DomainInvoker } from '../../src/interfaces/api/domain-invoker.service';
import { ManagementApi } from '../../src/interfaces/api/api.service';
import { McpApi } from '../../src/interfaces/mcp/mcp-api.service';
import { classifyApiError } from '../../src/interfaces/http/api-error';
import { ConnectorsController } from '../../src/modules/applications/connectors.operations';
import { ApplicationsController } from '../../src/modules/applications/applications.operations';
import { Applications } from '../../src/modules/applications/applications.service';
import { Application } from '../../src/modules/applications/application.entity';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { tenantRuntime, TenantMode } from '../../src/platform/database/tenant-runtime';
import { workloadSubject } from '../../src/modules/applications/connectors/definitions/entra/federation-contract';
import { entraFederationSetup } from '../../src/modules/applications/connectors/definitions/entra/federation';
import { EntraConnectionError } from '../../src/modules/applications/connectors/definitions/entra/connection-error';

const tenant = '11111111-1111-1111-1111-111111111111';
const directoryId = '22222222-2222-2222-2222-222222222222';
const clientId = '33333333-3333-3333-3333-333333333333';
const id = '44444444-4444-4444-4444-444444444444';
const actor = '55555555-5555-5555-5555-555555555555';

// Exercise a real TenantContext over an in-memory DB adapter: production mode is loaded
// by its transaction, then the connector signs after that transaction's ALS scope ends.
test('MCP onboarding exposes exact Entra trust before/after save and signs outside the initial transaction', async () => {
  const previousLog = process.env.API_ERROR_LOG_FILE;
  const logFile = join(tmpdir(), `entra-onboarding-mcp-${randomUUID()}.log`);
  process.env.API_ERROR_LOG_FILE = logFile;
  const previousKey = process.env.WORKLOAD_IDENTITY_SIGNING_KEY;
  const previousOrigin = process.env.APP_ORIGIN;
  const previousEnv = process.env.NODE_ENV;
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.WORKLOAD_IDENTITY_SIGNING_KEY = Buffer.from(
    privateKey.export({ type: 'pkcs8', format: 'pem' }),
  ).toString('base64');
  process.env.APP_ORIGIN = 'https://identitybox.example';
  process.env.NODE_ENV = 'test';
  let mode: TenantMode = 'production';
  let dbReads = 0;
  let denial = false;
  let tokenStatus = 200;
  let graphStatus = 200;
  let networkCalls = 0;
  const application = Object.assign(new Application(), {
    id,
    tenantId: tenant,
    version: 7,
    status: 'active',
    connectorType: 'entra',
    connectorConfig: {
      directoryId,
      clientId,
      workloadIdentity: 'identitybox',
      userProperties: [],
      groupProperties: [],
    },
  });
  const manager = {
    query: async (sql: string) =>
      sql.startsWith('SELECT tenant_runtime_available')
        ? [{ available: true }]
        : sql.startsWith('SELECT mode,lifecycle')
          ? [{ mode, lifecycle: 'ready' }]
          : [],
    findOneBy: async (type: unknown, where: any) => {
      if (type === Application)
        return where.tenantId === tenant && where.id === id ? application : null;
      dbReads++;
      return where.id === tenant ? { id: tenant, mode, lifecycle: 'ready' } : null;
    },
    findOne: async (_type: unknown, options: any) =>
      options.where.tenantId === tenant && options.where.id === id ? application : null,
  };
  const context = new TenantContext({ transaction: async (work: any) => work(manager) } as any);
  const applications = new Applications(context, {} as any, {} as any, {} as any, {} as any);
  const connectors = new ConnectorsController();
  const controller = new ApplicationsController(applications, {} as any);
  const originalSave = applications.save.bind(applications);
  applications.save = async (t, _a, body) => {
    assert.equal(t, tenant);
    assert.equal(body.connectorType, 'entra');
    return application;
  };
  const modules = {
    get: (type: unknown) =>
      type === EntraFederationOperations
        ? new EntraFederationOperations()
        : type === ConnectorsController
          ? connectors
          : type === ApplicationsController
            ? controller
            : {
                canActivate: () => {
                  if (denial) throw new ForbiddenException();
                  return true;
                },
              },
  } as ModuleRef;
  const api = new ManagementApi(new DomainInvoker(modules));
  const mcp = new McpApi(api);
  const request = { headers: { 'x-tenant-id': tenant }, userId: actor } as any;
  const call = (path: string, query = {}, method = 'GET', body?: unknown) =>
    mcp.request({ method, path: `/api/v1/${path}`, query, body }, request);
  const server = createMcpServer(mcp, request);
  const client = new Client({ name: 'entra-onboarding-regression', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const networkMock = mock.method(
    connectorNetwork,
    'externalFetch',
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      networkCalls++;
      if (String(input).includes('/token')) {
        // No fabricated outer runtime survives into network IO.
        assert.equal(tenantRuntime.getStore(), undefined);
        const params = new URLSearchParams(String(init?.body));
        assert.equal(params.has('client_secret'), false);
        const token = params.get('client_assertion')!;
        const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
        assert.equal(claims.sub, workloadSubject(tenant, directoryId, clientId));
        return tokenStatus === 200
          ? Response.json({ access_token: 'access' })
          : Response.json(
              {
                error: 'invalid_client',
                error_codes: [70021, 'unsafe', -1],
                error_description: 'SECRET-ASSERTION must never be exposed',
              },
              { status: tokenStatus },
            );
      }
      return Response.json(
        graphStatus === 200 ? { value: [] } : { error: { message: 'SECRET-GRAPH' } },
        { status: graphStatus },
      );
    },
  );
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const toolMetadata = await client.callTool({
      name: 'read_api',
      arguments: { path: '/api/v1/connectors/entra/federation', query: { directoryId, clientId } },
    });
    const receivedMetadata = (toolMetadata.structuredContent as any).body;
    assert.equal(toolMetadata.isError, undefined);
    assert.equal(receivedMetadata.subject, workloadSubject(tenant, directoryId, clientId));
    assert.equal(receivedMetadata.graphRequest.body.subject, receivedMetadata.subject);
    assert.deepEqual(receivedMetadata.portalFields, [
      { label: 'Federated credential scenario', value: 'Other issuer' },
      { label: 'Issuer', value: 'https://identitybox.example/auth/workload' },
      { label: 'Type', value: 'Explicit subject identifier' },
      { label: 'Value', value: workloadSubject(tenant, directoryId, clientId) },
      { label: 'Name', value: `identitybox-${tenant}` },
      { label: 'Description', value: 'Identitybox connector workload identity' },
      { label: 'Audience', value: 'api://AzureADTokenExchange' },
    ]);
    assert.equal(
      JSON.parse((toolMetadata.content as any)[0].text).body.subject,
      receivedMetadata.subject,
    );
    const savedMetadata = await client.callTool({
      name: 'read_api',
      arguments: { path: `/api/v1/applications/${id}/federation` },
    });
    assert.equal((savedMetadata.structuredContent as any).body.subject, receivedMetadata.subject);
    const guide = await client.callTool({
      name: 'workflow_guide',
      arguments: { task: 'application-onboarding' },
    });
    assert.match(JSON.stringify(guide.structuredContent), /portalFields/);
    const catalog = api.discover({ search: 'federation' });
    assert.ok(catalog.items.some((item) => item.path === '/api/v1/applications/:id/federation'));
    const metadataBinding = catalog.items.find(
      (item) => item.path === '/api/v1/connectors/entra/federation',
    )!;
    assert.ok((metadataBinding.querySchema as any).properties.directoryId);
    const info = (await call('connectors/entra/federation', { directoryId, clientId })).body as any;
    assert.equal(info.subject, workloadSubject(tenant, directoryId, clientId));
    assert.deepEqual(info.federatedCredential.audiences, ['api://AzureADTokenExchange']);
    assert.equal(
      info.graphRequest.url,
      `https://graph.microsoft.com/v1.0/applications(appId='${clientId}')/federatedIdentityCredentials`,
    );
    assert.equal(info.setup.externalAuthorizationRequired, true);
    assert.equal(info.setup.status, 'entra_configuration_not_verified');
    assert.equal((await call(`applications/${id}/federation`)).body.subject, info.subject);
    const detail = (await call(`applications/${id}`)).body as any;
    assert.equal(detail.federation.subject, info.subject);
    const config = application.connectorConfig;
    const saved = (
      await call('applications', {}, 'POST', {
        name: 'Entra',
        status: 'active',
        connectorType: 'entra',
        connectorConfig: config,
        missingAccountAction: 'keep',
      })
    ).body as any;
    assert.equal(saved.federation.subject, info.subject);
    const updated = (
      await call(`applications/${id}`, {}, 'PUT', {
        name: 'Entra',
        status: 'active',
        connectorType: 'entra',
        connectorConfig: config,
        missingAccountAction: 'keep',
        version: 7,
      })
    ).body as any;
    assert.equal(updated.federation.subject, info.subject);
    const description = (await call('connectors/entra')).body as any;
    assert.equal(
      description.federation.savedApplication.path,
      '/api/v1/applications/:id/federation',
    );
    await assert.rejects(
      call('connectors/entra/federation', { directoryId }),
      /both directoryId and clientId/,
    );
    assert.equal(tenantRuntime.getStore(), undefined);
    assert.deepEqual(
      (await call(`applications/${id}/test-connection`, {}, 'POST', {})).body.success,
      true,
    );
    assert.ok(dbReads >= 2);
    assert.deepEqual(
      (await call(`applications/${id}/preview-accounts`, {}, 'POST', {})).body.items,
      [],
    );
    tokenStatus = 400;
    await assert.rejects(
      call(`applications/${id}/test-connection`, {}, 'POST', {}),
      (error: unknown) => {
        const envelope = classifyApiError(error);
        assert.equal(envelope.status, 502);
        assert.equal((envelope.detail as any).code, 'ENTRA_AUTHENTICATION_FAILED');
        assert.deepEqual((envelope.detail as any).entraErrorCodes, [70021]);
        assert.ok(!JSON.stringify(envelope).includes('SECRET-ASSERTION'));
        return true;
      },
    );
    const authenticationFailure = await client.callTool({
      name: 'api_request',
      arguments: { method: 'POST', path: `/api/v1/applications/${id}/test-connection`, body: {} },
    });
    assert.equal(authenticationFailure.isError, true);
    const receivedError = authenticationFailure.structuredContent as any;
    assert.equal(receivedError.status, 502);
    assert.equal(receivedError.detail.code, 'ENTRA_AUTHENTICATION_FAILED');
    assert.deepEqual(receivedError.detail.entraErrorCodes, [70021]);
    assert.match(receivedError.requestId, /^[0-9a-f-]{36}$/);
    assert.ok(!JSON.stringify(authenticationFailure).includes('SECRET-ASSERTION'));
    const errorLog = await readFile(logFile, 'utf8');
    assert.ok(errorLog.includes(receivedError.requestId));
    assert.ok(!errorLog.includes('SECRET-ASSERTION'));
    tokenStatus = 200;
    graphStatus = 403;
    await assert.rejects(
      call(`applications/${id}/test-connection`, {}, 'POST', {}),
      (error: unknown) => {
        assert.ok(error instanceof EntraConnectionError);
        assert.equal(error.detail.phase, 'graph');
        assert.ok(!JSON.stringify(classifyApiError(error)).includes('SECRET-GRAPH'));
        return true;
      },
    );
    mode = 'sandbox';
    const beforeSandbox = networkCalls;
    await assert.rejects(
      call(`applications/${id}/test-connection`, {}, 'POST', {}),
      /sandbox policy/,
    );
    assert.equal(networkCalls, beforeSandbox);
    mode = 'production';
    request.headers['x-tenant-id'] = '66666666-6666-6666-6666-666666666666';
    await assert.rejects(call(`applications/${id}/federation`), /does not exist/);
    request.headers['x-tenant-id'] = tenant;
    denial = true;
    await assert.rejects(call(`applications/${id}/federation`), ForbiddenException);
    denial = false;
    assert.equal(
      classifyApiError(new BadGatewayException('SECRET-INTERNAL')).detail,
      'Internal server error',
    );
    delete process.env.WORKLOAD_IDENTITY_SIGNING_KEY;
    const unavailable = entraFederationSetup(tenant, directoryId, clientId);
    assert.equal(unavailable.available, false);
    assert.equal(unavailable.subject, info.subject);
    assert.equal(unavailable.federatedCredential, undefined);
  } finally {
    await client.close();
    await server.close();
    if (previousLog === undefined) delete process.env.API_ERROR_LOG_FILE;
    else process.env.API_ERROR_LOG_FILE = previousLog;
    await rm(logFile, { force: true });
    applications.save = originalSave;
    networkMock.mock.restore();
    for (const [key, value] of Object.entries({
      WORKLOAD_IDENTITY_SIGNING_KEY: previousKey,
      APP_ORIGIN: previousOrigin,
      NODE_ENV: previousEnv,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
