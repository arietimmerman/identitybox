import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConnectorsController } from '../../src/modules/applications/connectors.operations';
import { DomainInvoker } from '../../src/interfaces/api/domain-invoker.service';
import { ManagementApi } from '../../src/interfaces/api/api.service';

test('MCP catalog covers common workflows and connector contracts with shared validation', () => {
  const api = new ManagementApi(new DomainInvoker({} as any));
  for (const operationId of [
    'get/tenant/me',
    'get/connectors',
    'get/connectors/:id',
    'post/connectors/:id/validate',
    'post/applications',
    'post/applications/:id/test-connection',
    'post/applications/:id/preview-accounts',
    'put/applications/:id',
    'post/applications/:id/aggregate',
    'post/access-requests',
    'get/access-requests/approvals/:id/role',
    'post/access-requests/approvals/:id/decision',
    'get/access-requests/approval-history',
    'post/certification-campaigns/:id/items/:itemId/decision',
    'post/workgroups',
    'get/tenant/mcp',
    'delete/tenant/mcp/connections/:id',
  ]) {
    const catalog = api.discover({ operationId });
    assert.equal(catalog.total, 1, operationId);
    assert.ok(catalog.items[0].permissionHint);
  }
  const connector = new ConnectorsController();
  const csv = connector.detail('csv');
  const schema = csv.configSchema as any;
  assert.deepEqual(schema.$defs.type0.required, ['delimiter', 'idColumn', 'usernameColumn']);
  assert.ok((connector.schema('AttributeMapping').schema as any).$defs.type0.properties.transforms);
  assert.equal(
    connector.validate('csv', {
      config: { delimiter: ',', idColumn: 'id', usernameColumn: 'email' },
    }).valid,
    true,
  );
  assert.throws(() => connector.validate('csv', { config: { delimiter: 'invalid' } }));
  for (const manifest of connector.list().items) {
    const detail = connector.detail(manifest.id);
    assert.ok(detail.configSchema);
    assert.equal(
      detail.onboarding.operations.validate.path,
      `/api/v1/connectors/${manifest.id}/validate`,
    );
    assert.equal(detail.onboarding.operations.previewAccounts.method, 'POST');
    assert.ok(detail.onboarding.questions.length);
    assert.match(detail.onboarding.testInstructions, /Unsupported sampling/);
    assert.equal(detail.id, manifest.id);
  }
});
