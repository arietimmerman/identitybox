import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModuleRef } from '@nestjs/core';
import { DomainInvoker } from '../../src/interfaces/api/domain-invoker.service';
import { ManagementApi } from '../../src/interfaces/api/api.service';
import { McpApi } from '../../src/interfaces/mcp/mcp-api.service';
import { createOpenApiDocument } from '../../src/interfaces/api/openapi';
import {
  workflowOperationDocs,
  workflowExample,
  workflowTestExample,
} from '../../src/contracts/workflow-guidance';
import { validSteps } from '../../src/modules/access-requests/access-requests.policy';
import {
  simulateWorkflow,
  validateAnswers,
} from '../../src/modules/access-requests/workflow-forms';

const invoker = new DomainInvoker({} as ModuleRef);
const mcp = new McpApi(new ManagementApi(invoker));
const openapi = createOpenApiDocument(invoker);

test('MCP discovery and OpenAPI expose identical workflow guidance, request examples and schemas', () => {
  for (const [id, docs] of Object.entries(workflowOperationDocs)) {
    const entry = mcp.discover({ operationId: id }).items[0];
    assert.ok(entry, id);
    const operation = openapi.paths[entry.path.replace(/:([A-Za-z]+)/g, '{$1}')].post;
    assert.equal(entry.description, docs.description);
    assert.ok(operation.description.includes(docs.description));
    assert.deepEqual(operation.requestBody.content['application/json'].schema, entry.inputSchema);
    assert.deepEqual(operation.requestBody.content['application/json'].examples, entry.examples);
  }
  const entry = mcp.discover({ operationId: 'post/access-request-admin/workflow-test' }).items[0];
  assert.match(entry.description, /items\[\]\.variables/);
  assert.match(entry.description, /complete:true.*not that access was granted/);
  const schema = entry.inputSchema as any;
  const [approval, notification, form] = schema.properties.steps.items.oneOf;
  for (const text of [
    approval.properties.instructions,
    notification.properties.title,
    notification.properties.message,
    form.properties.form.properties.title,
    form.properties.form.properties.description,
    form.properties.form.properties.fields.items.properties.label,
    form.properties.form.properties.fields.items.properties.help,
  ]) {
    assert.match(text.description, /\{\{forms\.formKey\.fieldKey\}\}/);
    assert.match(text.description, /earlier forms only/);
    assert.ok(text.examples.length);
  }
  assert.match(schema.properties.steps.description, /never JavaScript/);
  assert.match(schema.properties.steps.description, /self and forward references/);
  assert.match(schema.properties.forms.description, /not.*answer key/);
  assert.deepEqual(approval.properties.when.examples[0], {
    form: 'context',
    field: 'sensitive',
    operator: 'equals',
    value: true,
  });
});

test('published create, update, simulation and form-submit examples pass runtime validation', () => {
  for (const [id, doc] of Object.entries(workflowOperationDocs)) {
    for (const example of Object.values(doc.examples ?? {})) {
      const body = example.value as any;
      if (id.endsWith('/form')) {
        const form = workflowExample.steps[0];
        assert.equal(form.type, 'form');
        if (form.type === 'form')
          assert.deepEqual(validateAnswers(form.form!, body.answers), body.answers);
      } else assert.doesNotThrow(() => validSteps(body.steps));
    }
  }
  const result = simulateWorkflow(validSteps(workflowTestExample.steps), workflowTestExample.forms);
  assert.equal(result.complete, true);
  assert.equal(result.variables['forms.context.sensitive'], false);
  assert.equal(result.trace[1].instructions, 'Review the purpose: Project Atlas');
  assert.equal(result.trace[2].status, 'skipped');
  assert.equal(result.trace[3].message, 'Your request for Project Atlas has been reviewed.');
});
