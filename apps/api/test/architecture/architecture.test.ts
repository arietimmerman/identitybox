import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ModuleRef } from '@nestjs/core';
import ts from 'typescript';
import { DomainInvoker } from '../../src/interfaces/api/domain-invoker.service';
import { workspacePath } from '../../src/platform/config/workspace-paths';

const sourceRoot = resolve(__dirname, '../../src');
function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : path.endsWith('.ts') ? [path] : [];
  });
}

test('domain services and platform utilities do not depend on HTTP adapters', () => {
  for (const file of sourceFiles(sourceRoot)) {
    const location = relative(sourceRoot, file);
    if (!location.startsWith('modules/') && !location.startsWith('platform/')) continue;
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    for (const node of source.statements) {
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
      const target = resolve(file, '..', node.moduleSpecifier.text);
      assert.ok(
        !target.startsWith(join(sourceRoot, 'interfaces') + '/'),
        `${location} imports a transport adapter`,
      );
    }
  }
});

test('shared application, transport and issuer layers do not import an individual connector', () => {
  const shared = [
    'modules/applications/applications.service.ts',
    'modules/applications/applications.operations.ts',
    'modules/applications/connectors.operations.ts',
    'modules/applications/connectors/connector-metadata.ts',
    'modules/applications/connectors/definitions/webservices/connector.ts',
    'modules/applications/connectors/remote-http.ts',
    'interfaces/http/api-error.ts',
    'interfaces/mcp/mcp-guidance.ts',
    'platform/security/workload-issuer.ts',
  ];
  for (const location of shared) {
    const file = join(sourceRoot, location);
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    for (const node of source.statements) {
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
      const target = resolve(file, '..', node.moduleSpecifier.text);
      const definitions = join(sourceRoot, 'modules/applications/connectors/definitions') + '/';
      assert.ok(
        !target.startsWith(definitions) ||
          target.endsWith('/definitions/catalog') ||
          target.endsWith('/definitions/types') ||
          target.startsWith(definitions + 'webservices/'),
        `${location} imports provider implementation ${node.moduleSpecifier.text}`,
      );
    }
  }
});

test('each task has exactly one canonical method/path in the shared catalog', () => {
  const bindings = new DomainInvoker({} as ModuleRef).publicBindings();
  assert.ok(bindings.length > 100);
  assert.equal(new Set(bindings.map((b) => `${b.method} ${b.path}`)).size, bindings.length);
  assert.equal(new Set(bindings.map((b) => b.name)).size, bindings.length);
});

test('workspace paths remain independent of source depth and process working directory', () => {
  assert.equal(
    workspacePath('logs/api-errors.log'),
    resolve(__dirname, '../../../../logs/api-errors.log'),
  );
  assert.equal(workspacePath('.env'), resolve(__dirname, '../../../../.env'));
});

test(
  'worker composition resolves its services without registering HTTP adapters',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource } = await import('../../src/platform/database/data-source');
    const admin = await adminSource().initialize();
    try {
      await admin.runMigrations({ transaction: 'all' });
    } finally {
      await admin.destroy();
    }
    const { NestFactory } = await import('@nestjs/core');
    const { DomainModule } = await import('../../src/modules/domain.module');
    const { IdentityRefreshWorker } = await import(
      '../../src/modules/identities/identity-refresh.worker'
    );
    const { RoleAssignmentWorker } = await import('../../src/modules/roles/role-assignment.worker');
    const { Provisioning } = await import('../../src/modules/provisioning/provisioning.service');
    const { ApiController } = await import('../../src/interfaces/api/api.controller');
    const application = await NestFactory.createApplicationContext(DomainModule, { logger: false });
    try {
      assert.ok(application.get(IdentityRefreshWorker));
      assert.ok(application.get(RoleAssignmentWorker));
      assert.ok(application.get(Provisioning));
      assert.throws(() => application.get(ApiController));
    } finally {
      await application.close();
    }
  },
);
