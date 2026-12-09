import type { WorkflowStep } from './workflow';

export const workflowVariableGuidance =
  'Each submitted answer is a request-item-scoped variable named forms.<formKey>.<fieldKey>, using stable form.key and field.key identifiers, not display labels. ' +
  'In supported text use {{forms.context.reason}} (optional whitespace inside braces). Supported fields: approval.instructions, notification.title/message, and later form.title/description/fields[].label/help. ' +
  'Only earlier form steps may be referenced; unknown, malformed, self and forward references fail validation on save and test. Renaming keys or reordering forms requires updating references. ' +
  'Interpolation is literal text, never JavaScript, property traversal or recursive evaluation of answers. Missing optional answers or skipped forms render empty text; booleans render Yes/No and zero is preserved. ' +
  'For conditions use when={form:"context",field:"sensitive",operator:"equals",value:true}, not a template string. Values retain string/number/boolean types; missing answers match neither equals nor notEquals. ' +
  'Variables cannot select approvers/recipients, change permissions, prefill answers or write identity/application attributes. Existing requests retain their original workflow snapshot.';

export const workflowExample = {
  name: 'Project access with form variables',
  steps: [
    {
      type: 'form',
      form: {
        key: 'context',
        title: 'Project context',
        fields: [
          { key: 'reason', label: 'Why do you need access?', type: 'textarea', required: true },
          { key: 'sensitive', label: 'Sensitive data?', type: 'checkbox', required: true },
        ],
      },
    },
    {
      type: 'approval',
      mode: 'serial',
      approvers: [{ type: 'manager' }],
      instructions: 'Review the purpose: {{forms.context.reason}}',
    },
    {
      type: 'approval',
      mode: 'parallel',
      parallelPolicy: 'all',
      approvers: [{ type: 'targetOwner' }],
      when: { form: 'context', field: 'sensitive', operator: 'equals', value: true },
    },
    {
      type: 'notification',
      recipients: [{ type: 'requester' }],
      message: 'Your request for {{forms.context.reason}} has been reviewed.',
    },
  ] satisfies WorkflowStep[],
};
export const workflowTestExample = {
  ...workflowExample,
  forms: { context: { reason: 'Project Atlas', sensitive: false } },
};
export const workflowTestGuidance =
  'Send the complete workflow body (name and steps), plus forms keyed by form.key and answers keyed by field.key; for example forms={context:{reason:"Project Atlas",sensitive:false}}. ' +
  'Do not use forms.context.reason as an answer key, and do not send numbers or booleans as strings. ' +
  'Response variables is a flat object such as {"forms.context.reason":"Project Atlas","forms.context.sensitive":false}. Request-detail responses expose the same map at items[].variables. ' +
  'Response trace uses zero-based index and status completed, approval required, skipped or awaiting form; reached steps include resolved notification title/message, approval instructions or a rendered form definition. ' +
  'A missing form submission stops simulation with awaiting form and complete:false, even when every field is optional; supply {} for an intentionally empty optional form. ' +
  'complete:true means the simulation reached the end, not that access was granted. It assumes approvals succeed, resolves no real approvers, sends no messages and makes no writes. For real execution submit an access request, complete its forms and decide its assigned approvals.';

export const workflowOperationDocs: Record<
  string,
  { description: string; examples?: Record<string, { summary: string; value: unknown }> }
> = {
  'post/access-request-admin/workflows': {
    description:
      'Create an ordered workflow with 2–30 steps, at least one unconditional approval and a notification. Forms pause for the original requester. ' +
      workflowVariableGuidance +
      ' Validate using POST /api/v1/access-request-admin/workflow-test before saving.',
    examples: {
      formVariables: {
        summary:
          'Collect a reason, require manager approval and conditionally review sensitive access',
        value: workflowExample,
      },
    },
  },
  'post/access-request-admin/workflows/:id': {
    description:
      'Update a workflow using its latest version from GET /api/v1/access-request-admin/workflows. Preserve unrelated configuration. ' +
      workflowVariableGuidance,
    examples: {
      formVariables: {
        summary: 'Replace version with the version read from the current workflow',
        value: { ...workflowExample, version: 1 },
      },
    },
  },
  'post/access-request-admin/workflow-test': {
    description: workflowVariableGuidance + ' ' + workflowTestGuidance,
    examples: {
      formVariables: {
        summary:
          'Simulate a non-sensitive request: skip the conditional approval and inspect resolved text',
        value: workflowTestExample,
      },
    },
  },
  'post/access-requests/items/:id/form': {
    description:
      'Complete the current form as the original requester. Read GET /api/v1/access-requests/form-tasks for the item id, zero-based currentStep and workflowSteps[currentStep].form. Submit answers keyed by field.key with native string/number/boolean values, not variable paths or templates. The request and item must still be pending at the supplied stepIndex; stale/duplicate submissions return 409. Responses expose submitted answers and typed variables under items[].variables. This operation advances the real workflow and may trigger approvals, notifications or fulfillment.',
    examples: {
      answers: {
        summary: 'Submit the first form from the project-access example',
        value: { stepIndex: 0, answers: { reason: 'Project Atlas', sensitive: false } },
      },
    },
  },
};
