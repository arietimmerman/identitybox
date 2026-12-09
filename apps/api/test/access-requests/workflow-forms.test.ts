import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModuleRef } from '@nestjs/core';
import { DomainInvoker } from '../../src/interfaces/api/domain-invoker.service';
import { ManagementApi } from '../../src/interfaces/api/api.service';
import { AccessRequestAdminController } from '../../src/modules/access-requests/access-requests.operations';
import { validSteps } from '../../src/modules/access-requests/access-requests.policy';
import {
  validateAnswers,
  simulateWorkflow,
  shouldRun,
} from '../../src/modules/access-requests/workflow-forms';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import {
  AccessRequest,
  AccessRequestItem,
  AccessApproval,
} from '../../src/modules/access-requests/access-request.entities';
import type { WorkflowStep, WorkflowForm } from '../../src/contracts/workflow';
const form: WorkflowForm = {
  key: 'context',
  title: 'Business context',
  fields: [
    { key: 'reason', label: 'Reason', type: 'textarea', required: true },
    { key: 'sensitive', label: 'Sensitive data', type: 'checkbox', required: true },
    { key: 'days', label: 'Days', type: 'number' },
    { key: 'team', label: 'Team', type: 'select', options: ['Finance', 'Engineering'] },
    { key: 'until', label: 'Until', type: 'date' },
  ],
};
const steps: WorkflowStep[] = [
  { type: 'form', form },
  { type: 'approval', mode: 'serial', approvers: [{ type: 'manager' }] },
  {
    type: 'approval',
    mode: 'parallel',
    parallelPolicy: 'all',
    approvers: [{ type: 'targetOwner' }],
    when: { form: 'context', field: 'sensitive', operator: 'equals', value: true },
  },
  { type: 'notification', recipients: [{ type: 'requester' }] },
  {
    type: 'form',
    form: {
      key: 'confirmation',
      title: 'Final details',
      fields: [{ key: 'note', label: 'Note', type: 'text' }],
    },
  },
];
test('forms enforce field keys, types, limits, choices, dates and required answers', () => {
  assert.doesNotThrow(() => validSteps(steps));
  assert.deepEqual(validateAnswers(form, { reason: 'Work', sensitive: false, days: 0 }), {
    reason: 'Work',
    sensitive: false,
    days: 0,
  });
  for (const answer of [
    {},
    { reason: '   ', sensitive: true },
    { reason: 'Work', sensitive: 'true' },
    { reason: 'Work', sensitive: true, team: 'Unknown' },
    { reason: 'Work', sensitive: true, until: '2026-02-30' },
    { reason: 'Work', sensitive: true, extra: 1 },
    { reason: 'Work', sensitive: true, days: Infinity },
  ])
    assert.throws(() => validateAnswers(form, answer as any));
  for (const fields of [
    [],
    [form.fields[0], form.fields[0]],
    [{ key: '__proto__', label: 'Bad', type: 'text' }],
    [{ key: 'x', label: 'Choice', type: 'select', options: ['x', 'x'] }],
  ])
    assert.throws(() =>
      validSteps([{ type: 'form', form: { ...form, fields } } as any, ...steps.slice(1)]),
    );
});
test('conditions only reference prior typed fields; missing responses never match; an unconditional approval is required', () => {
  assert.throws(() => validSteps([steps[2], ...steps]));
  assert.throws(() =>
    validSteps([
      steps[0],
      {
        ...steps[2],
        when: { form: 'context', field: 'sensitive', operator: 'equals', value: 'true' },
      },
      steps[3],
    ]),
  );
  assert.throws(() => validSteps([steps[0], steps[2], steps[3]]));
  assert.equal(
    shouldRun(
      {
        ...steps[2],
        when: { form: 'context', field: 'sensitive', operator: 'notEquals', value: true },
      },
      {},
    ),
    false,
  );
  assert.throws(() => validSteps([steps[0], steps[0], ...steps.slice(1)]));
});
test('simulation uses actual field validation and routes mixed approval/form sequences without side effects', () => {
  assert.equal(simulateWorkflow(steps, {}).complete, false);
  const result = simulateWorkflow(steps, {
    context: { reason: 'Support', sensitive: false },
    confirmation: { note: 'Ready' },
  });
  assert.deepEqual(
    result.trace.map((s) => s.status),
    ['completed', 'approval required', 'skipped', 'completed', 'completed'],
  );
  assert.equal(result.complete, true);
  assert.equal(
    simulateWorkflow(steps, { context: { reason: 'Support', sensitive: true } }).trace[2].status,
    'approval required',
  );
});
test('workflow test is discoverable through canonical API and validates nested form values', async () => {
  const handler = new AccessRequestAdminController({} as any, {} as any);
  const api = new ManagementApi(
    new DomainInvoker({
      get: (type: unknown) =>
        type === AccessRequestAdminController ? handler : { canActivate: () => true },
    } as ModuleRef),
  );
  assert.equal(
    api.discover({ operationId: 'post/access-request-admin/workflow-test' }).items.length,
    1,
  );
  const schema = api.discover({ operationId: 'post/access-request-admin/workflow-test' }).items[0]
    .inputSchema as any;
  assert.equal(schema.properties.steps.type, 'array');
  assert.ok(
    schema.properties.steps.items.oneOf.some((s: any) => s.properties.type.const === 'form'),
  );
  assert.deepEqual(schema.properties.forms.additionalProperties.additionalProperties.type, [
    'string',
    'number',
    'boolean',
  ]);
  const result = (await api.execute(
    'POST',
    '/api/v1/access-request-admin/workflow-test',
    {},
    { name: 'Example', steps, forms: { context: { reason: 'Work', sensitive: false } } },
    { headers: { 'x-tenant-id': '11111111-1111-4111-8111-111111111111' }, userId: 'user' } as any,
  )) as any;
  assert.equal(result.simulation, true);
  await assert.rejects(
    api.execute(
      'POST',
      '/api/v1/access-request-admin/workflow-test',
      {},
      { name: 'Example', steps, forms: { context: { reason: 'Work', sensitive: 'yes' } } },
      { headers: { 'x-tenant-id': '11111111-1111-4111-8111-111111111111' }, userId: 'user' } as any,
    ),
  );
});
function fixture() {
  const service = new AccessRequests({} as any, {} as any, {} as any);
  const item = Object.assign(new AccessRequestItem(), {
    id: 'item',
    tenantId: 'tenant',
    requestId: 'request',
    workflowSteps: steps,
    currentStep: 0,
    status: 'pending',
    formResponses: {},
  });
  const request = Object.assign(new AccessRequest(), {
    id: 'request',
    status: 'pending',
    requesterIdentityId: 'requester',
  });
  let actor = 'requester';
  let advanced = -1;
  const manager: any = {
    query: async () => [],
    findOneBy: async () => item,
    findOne: async (entity: any, options: any) =>
      entity === AccessRequest
        ? options.where.requesterIdentityId === actor && actor === 'requester'
          ? request
          : null
        : item,
    save: async (_entity: any, value: any) => value,
  };
  service.run = async (_tenant, _user, work) => work(manager);
  service.requester = async () => ({ id: actor }) as any;
  service.advance = async (_m, _tenant, _request, _item, index) => {
    advanced = index;
    item.currentStep = index;
  };
  service.detail = async () => ({ items: [item] }) as any;
  return {
    service,
    item,
    request,
    manager,
    setActor: (a: string) => {
      actor = a;
    },
    advanced: () => advanced,
  };
}
test('form submission enforces requester, current step, status, validation and duplicate prevention', async () => {
  const f = fixture();
  f.setActor('outsider');
  await assert.rejects(
    f.service.submitForm('tenant', 'user', 'item', 0, { reason: 'Work', sensitive: true }),
    /not found/,
  );
  f.setActor('requester');
  await assert.rejects(
    f.service.submitForm('tenant', 'user', 'item', 1, { reason: 'Work', sensitive: true }),
    /no longer pending/,
  );
  await assert.rejects(
    f.service.submitForm('tenant', 'user', 'item', 0, { reason: 'Work' }),
    /required/,
  );
  assert.equal(f.advanced(), -1);
  await f.service.submitForm('tenant', 'user', 'item', 0, { reason: 'Work', sensitive: true });
  assert.equal(f.item.formResponses.context.submittedBy, 'requester');
  assert.equal(f.advanced(), 1);
  await assert.rejects(
    f.service.submitForm('tenant', 'user', 'item', 0, { reason: 'Again', sensitive: false }),
    /no longer pending/,
  );
  const cancelled = fixture();
  cancelled.request.status = 'cancelled';
  await assert.rejects(
    cancelled.service.submitForm('tenant', 'user', 'item', 0, { reason: 'Work', sensitive: true }),
    /no longer pending/,
  );
});
test('advance pauses for forms and skips conditional approvals before creating serial/parallel work', async () => {
  const service = new AccessRequests({} as any, {} as any, {} as any);
  const saved: any[] = [];
  const manager: any = {
    find: async () => [],
    save: async (entity: any, value: any) => {
      saved.push([entity, value]);
      return value;
    },
    create: (_entity: any, value: any) => value,
  };
  const item = Object.assign(new AccessRequestItem(), {
    id: 'item',
    workflowSteps: steps,
    currentStep: 0,
    formResponses: {},
    skippedSteps: [],
  });
  const request = Object.assign(new AccessRequest(), { requesterIdentityId: 'requester' });
  service.notification = async () => {};
  service.resolvedApprovers = async () => ['one', 'two'];
  await service.advance(manager, 'tenant', request, item, 0);
  assert.equal(item.currentStep, 0);
  assert.equal(
    saved.some(([entity]) => entity === AccessApproval),
    false,
  );
  item.formResponses = {
    context: { answers: { sensitive: false }, submittedAt: 'now', submittedBy: 'requester' },
  };
  await service.advance(manager, 'tenant', request, item, 1);
  assert.deepEqual(
    saved.find(([entity]) => entity === AccessApproval)[1].map((a: any) => a.status),
    ['pending', 'waiting'],
  );
  await service.advance(manager, 'tenant', request, item, 2);
  assert.deepEqual(item.skippedSteps, [2]);
  assert.equal(item.currentStep, 4);
  saved.length = 0;
  item.formResponses.context.answers.sensitive = true;
  await service.advance(manager, 'tenant', request, item, 2);
  assert.deepEqual(
    saved.find(([entity]) => entity === AccessApproval)[1].map((a: any) => a.status),
    ['pending', 'pending'],
  );
});

test('malformed approval and notification principals fail with validation errors', () => {
  for (const malformed of [
    { type: 'approval', mode: 'serial', approvers: [null] },
    { type: 'notification', recipients: [null] },
  ]) {
    assert.throws(() => validSteps([malformed, ...steps] as any), /Invalid .* recipient/);
  }
});

test('form variables resolve into later text and remain typed in API simulation', () => {
  const sequence = structuredClone(steps);
  (sequence[1] as any).instructions =
    'Review {{forms.context.reason}}. Sensitive: {{forms.context.sensitive}}. Days: {{forms.context.days}}';
  (sequence[3] as any).title = 'Access for {{forms.context.team}}';
  (sequence[3] as any).message = 'Purpose: {{ forms.context.reason }}';
  (sequence[4] as any).form.description = 'Confirm access for {{forms.context.team}}';
  validSteps(sequence);
  const result = simulateWorkflow(sequence, {
    context: { reason: 'Atlas', sensitive: false, days: 0, team: 'Engineering' },
  });
  assert.equal(result.variables['forms.context.sensitive'], false);
  assert.equal(result.variables['forms.context.days'], 0);
  assert.equal(result.trace[1].instructions, 'Review Atlas. Sensitive: No. Days: 0');
  assert.equal(result.trace[3].title, 'Access for Engineering');
  assert.equal(result.trace[3].message, 'Purpose: Atlas');
  assert.equal(result.trace[4].form?.description, 'Confirm access for Engineering');
});

test('variable references reject future, unknown, malformed and executable expressions', () => {
  for (const reference of [
    '{{forms.confirmation.note}}',
    '{{forms.context.missing}}',
    '{{process.env.SECRET}}',
    '{{forms.context.reason.toUpperCase()}}',
    '{{forms.context.reason',
  ]) {
    const sequence = structuredClone(steps);
    (sequence[1] as any).instructions = reference;
    assert.throws(() => validSteps(sequence), /variable|use \{\{/);
  }
  const sequence = structuredClone(steps);
  (sequence[0] as any).form.description = '{{forms.context.reason}}';
  assert.throws(() => validSteps(sequence), /unknown or later/);
});

test('variables are literal, bounded, isolated by item and do not reinterpret supplied answers', async () => {
  const { renderWorkflowText, resolvedWorkflowForm } = await import(
    '../../src/contracts/workflow-variables'
  );
  const responses = {
    context: {
      answers: { reason: '<script>{{forms.context.days}}</script>', days: 0 },
      submittedAt: '',
      submittedBy: 'requester',
    },
  };
  assert.equal(
    renderWorkflowText('{{forms.context.reason}}', responses),
    '<script>{{forms.context.days}}</script>',
  );
  assert.equal(renderWorkflowText('{{forms.context.reason}}', {}), '');
  assert.equal(renderWorkflowText('{{forms.context.reason}}', responses, 5), '<scri');
  assert.equal(renderWorkflowText('Zero: {{forms.context.days}}', responses), 'Zero: 0');
  const template = { ...form, description: 'Reason: {{forms.context.reason}}' };
  const resolved = resolvedWorkflowForm(template, responses);
  assert.equal(resolved.description, 'Reason: <script>{{forms.context.days}}</script>');
  assert.equal(template.description, 'Reason: {{forms.context.reason}}');
});

test('persisted notifications use the same form-variable resolver as simulation', async () => {
  const service = new AccessRequests({} as any, {} as any, {} as any);
  service.recipients = async () => [{ id: 'recipient', email: 'recipient@example.com' }] as any;
  let saved: any;
  const manager: any = {
    findOneBy: async () => ({ name: 'Target' }),
    create: (_entity: any, value: any) => value,
    save: async (_entity: any, value: any) => {
      saved = value;
    },
  };
  const item = Object.assign(new AccessRequestItem(), {
    id: 'item',
    action: 'grant',
    formResponses: {
      context: { answers: { reason: 'Atlas' }, submittedAt: '', submittedBy: 'requester' },
    },
  });
  await service.notification(
    manager,
    'tenant',
    item,
    'requester',
    {
      type: 'notification',
      recipients: [{ type: 'requester' }],
      title: 'Review {{forms.context.reason}}',
      message: 'Purpose: {{forms.context.reason}}',
    },
    [],
  );
  assert.equal(saved.subject, 'Review Atlas');
  assert.equal(saved.message, 'Purpose: Atlas');
});
