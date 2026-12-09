import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { Module } from '@nestjs/common';
import { ModuleRef, NestFactory } from '@nestjs/core';
import { DomainInvoker } from '../../src/interfaces/api/domain-invoker.service';
import { OpenApiController } from '../../src/interfaces/api/openapi.controller';
import { createOpenApiDocument } from '../../src/interfaces/api/openapi';

const invoker = new DomainInvoker({} as ModuleRef);
test('OpenAPI covers every registered route with validation, authorization and HTTP semantics', () => {
  const document = createOpenApiDocument(invoker);
  const ids = new Set();
  for (const binding of invoker.bindings) {
    const path = '/api/v1/' + binding.path.replace(/:([A-Za-z]+)/g, '{$1}');
    const operation = document.paths[path][binding.method.toLowerCase()];
    assert.equal(operation.operationId, binding.name);
    assert.ok(!ids.has(operation.operationId));
    ids.add(operation.operationId);
    assert.ok(
      operation.description.includes('checks') || operation.description.includes('administrator'),
    );
    assert.ok(operation.responses[binding.method === 'POST' ? '201' : '200']);
    assert.deepEqual(
      operation.parameters.filter((p: any) => p.in === 'path').map((p: any) => p.name),
      binding.parameters,
    );
    assert.ok(
      operation.parameters.filter((p: any) => p.in === 'path').every((p: any) => p.required),
    );
  }
  assert.deepEqual(document.security, [{ bearerAuth: [] }]);
  assert.equal(document.components.parameters.TenantId.required, true);
  const create = document.paths['/api/v1/roles'].post;
  assert.ok(create.requestBody.content['application/json'].schema.required.includes('name'));
  const detail = document.paths['/api/v1/roles/{id}'].get;
  assert.equal(detail.requestBody, undefined);
  assert.equal(detail.parameters.find((p: any) => p.name === 'id').schema.format, 'uuid');
  const list = document.paths['/api/v1/identities'].get;
  assert.equal(list.requestBody, undefined);
  assert.equal(list.parameters.find((p: any) => p.name === 'limit').schema.maximum, 100);
  assert.equal(list.parameters.find((p: any) => p.name === 'limit').required, false);
  const update = document.paths['/api/v1/identities/{id}'].put;
  assert.ok(update.requestBody.content['application/json'].schema.required.includes('version'));
  assert.equal(
    document.paths['/api/v1/operations'].get.responses['200'].content['application/json'].schema
      .properties.items.type,
    'array',
  );
  assert.equal(JSON.stringify(document), JSON.stringify(createOpenApiDocument(invoker)));
});

test('specification is publicly served as JSON without resolving tenant services', async () => {
  @Module({
    controllers: [OpenApiController],
    providers: [{ provide: DomainInvoker, useValue: invoker }],
  })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false });
  try {
    await app.listen(0, '127.0.0.1');
    const response = await fetch((await app.getUrl()) + '/api/openapi.json');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type')!, /application\/json/);
    assert.deepEqual(
      await response.json(),
      JSON.parse(JSON.stringify(createOpenApiDocument(invoker))),
    );
  } finally {
    await app.close();
  }
});

test('published repository specification matches the current route definitions', () => {
  const saved = JSON.parse(
    readFileSync(resolve(__dirname, '../../../../docs/openapi.json'), 'utf8'),
  );
  assert.deepEqual(
    saved,
    JSON.parse(JSON.stringify(createOpenApiDocument(invoker))),
    'Regenerate docs/openapi.json with npm run openapi:generate -w @identitybox/api',
  );
});
