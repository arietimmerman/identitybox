import { workflowVariableGuidance, workflowExample } from './workflow-guidance';
const identifier = {
  type: 'string',
  pattern: '^[A-Za-z][A-Za-z0-9_]{0,63}$',
  description:
    'Stable variable identifier, not a display label. Reserved keys constructor, prototype and __proto__ are rejected.',
};
const templateText = (maxLength: number, renderedLimit: number, example: string) => ({
  type: 'string',
  maxLength,
  description: `Literal text supporting {{forms.formKey.fieldKey}} from earlier forms only. Missing answers become empty text; booleans render Yes/No. Expanded output is truncated to ${renderedLimit} characters. No expressions or recursive evaluation.`,
  examples: [example],
});
const answer = { type: ['string', 'number', 'boolean'] };
export const formAnswersSchema = {
  type: 'object',
  description:
    'Answers keyed by field.key, not forms.formKey.fieldKey. Use native types: number for number, boolean for checkbox, strings for text/textarea/select/date (YYYY-MM-DD). Unknown keys, missing required answers, invalid choices/dates/types and submissions over 64 KB are rejected. No is a valid required checkbox answer.',
  additionalProperties: answer,
  examples: [{ reason: 'Project Atlas', sensitive: false }],
};
const condition = {
  type: 'object',
  description:
    'Compare an earlier form answer using native types, not {{...}} interpolation. Missing answers match neither operator. Keep at least one approval unconditional.',
  examples: [{ form: 'context', field: 'sensitive', operator: 'equals', value: true }],
  required: ['form', 'field', 'operator', 'value'],
  properties: {
    form: identifier,
    field: identifier,
    operator: { enum: ['equals', 'notEquals'] },
    value: answer,
  },
};
const field = {
  type: 'object',
  required: ['key', 'label', 'type'],
  properties: {
    key: identifier,
    label: {
      ...templateText(120, 500, 'Confirm access for {{forms.context.reason}}'),
      minLength: 1,
    },
    type: { enum: ['text', 'textarea', 'number', 'date', 'select', 'checkbox'] },
    required: { type: 'boolean' },
    help: templateText(500, 2000, 'Earlier reason: {{forms.context.reason}}'),
    options: {
      type: 'array',
      minItems: 1,
      maxItems: 50,
      uniqueItems: true,
      items: { type: 'string', minLength: 1, maxLength: 120 },
    },
  },
};
const principal = (types: string[]) => ({
  type: 'array',
  minItems: 1,
  maxItems: 20,
  items: {
    type: 'object',
    required: ['type'],
    properties: {
      type: { enum: types },
      identityId: { type: 'string', format: 'uuid' },
      workgroupId: { type: 'string', format: 'uuid' },
    },
  },
});
export const workflowStepsSchema = {
  type: 'array',
  minItems: 2,
  maxItems: 30,
  description:
    'Ordered steps. Requires an unconditional approval and a notification. Forms pause for the original requester. ' +
    workflowVariableGuidance,
  examples: [workflowExample.steps],
  items: {
    oneOf: [
      {
        type: 'object',
        required: ['type', 'mode', 'approvers'],
        properties: {
          type: { const: 'approval' },
          when: condition,
          instructions: templateText(2000, 8000, 'Review the purpose: {{forms.context.reason}}'),
          mode: { enum: ['serial', 'parallel'] },
          parallelPolicy: { enum: ['all', 'first'] },
          approvers: principal(['subjectOwner', 'manager', 'targetOwner', 'identity', 'workgroup']),
        },
      },
      {
        type: 'object',
        required: ['type', 'recipients'],
        properties: {
          type: { const: 'notification' },
          when: condition,
          recipients: principal(['requester', 'subject', 'approvers', 'identity', 'workgroup']),
          title: templateText(200, 200, 'Request for {{forms.context.reason}}'),
          message: templateText(
            2000,
            8000,
            'Your request for {{forms.context.reason}} has been reviewed.',
          ),
        },
      },
      {
        type: 'object',
        required: ['type', 'form'],
        properties: {
          type: { const: 'form' },
          when: condition,
          form: {
            type: 'object',
            required: ['key', 'title', 'fields'],
            properties: {
              key: identifier,
              title: {
                ...templateText(120, 200, 'Follow-up for {{forms.context.reason}}'),
                minLength: 1,
              },
              description: templateText(
                2000,
                8000,
                'Confirm the details for {{forms.context.reason}}',
              ),
              fields: { type: 'array', minItems: 1, maxItems: 30, items: field },
            },
          },
        },
      },
    ],
  },
};
