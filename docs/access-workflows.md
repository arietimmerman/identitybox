# Access workflows and forms

Administrators configure workflows under **Access request administration → Workflows** and bind them to requestable roles or entitlements, independently for grants and removals. The visual canvas connects submission, configured steps and fulfillment. On wide screens, the flow and its settings scroll independently. On narrow screens, selecting a step opens its settings in the same space. **Back to flow** returns to the selected step. Use **Workflow settings** to edit the name and availability. Select a node to edit it; use insertion points to add a step at any position, and arrow controls to reorder it. Existing requests keep their submitted workflow snapshot, including form definitions and conditions.

## Steps and execution

- **Approval:** combine multiple steps. Within each step, serial mode asks every resolved approver in order; parallel mode asks them together, using either all approvals or the first response. A rejection stops the item. Identities, managers, identity/access owners and workgroups use the existing tenant-scoped resolution and self-approval restrictions.
- **Request information:** pauses the item until its original requester submits the form. Place it immediately after submission, between approvals, or after the final approval. Pending forms appear in a paginated **My requests → Information needed from you** queue and trigger a requester notification. They are not approval decisions and do not grant access.
- **Notification:** sends the configured update and continues.

The workflow needs at least one unconditional approval and one notification, with 2–30 steps total. Fulfillment starts only after all reached steps finish. Provisioning and observed access remain separate from workflow approval. Cancellation or rejection prevents subsequent form submissions. Each item in a request has its own answers and workflow progress.

## Form builder

Each form step contains its own title, instructions and 1–30 ordered questions. Supported answers are short text (500 characters), long text (4,000 characters), numbers, dates, choices (up to 50 options), and yes/no. Questions have a label, optional hint and required flag. Required yes/no means the user must choose an answer; **No** is valid. Preview opens a full-page requester view that hides the workflow canvas and administration controls. It uses the same fields, required-answer validation and submit label as the real form. Submitting the preview shows a local confirmation without saving answers or advancing a request. Back to editor or Escape returns to the unchanged draft; each preview starts with empty answers.

Stable form and field keys identify values in API responses and conditions. Keys start with a letter and contain only letters, digits and underscores, up to 64 characters. Form keys must be unique within a workflow; field keys must be unique within a form. Changing keys or moving referenced forms can invalidate conditions, which the server rejects on save and test. Forms are embedded in workflows, not a separate shared form catalog. Forms collect workflow evidence; they do not write identity attributes, credentials or arbitrary application data.

Answers are server validated, limited to 64 KB per form submission, and persisted with the submitter and timestamp. Unknown fields, invalid types, invalid dates, unknown choices and missing required values are rejected. Later approvers and authorized request viewers can read responses. Existing tenant RLS and audit attribution cover the item updates. Only the original requester can submit, even if someone else is receiving access. Submissions lock the parent request and item, check the exact pending step and advance within the same transaction; duplicate/stale submissions return a conflict.

## Use form answers as variables

Every submitted answer is available to later steps as `forms.<form key>.<field key>`, for example `forms.context.reason`. In notification titles/messages, reviewer instructions, and later form titles, instructions, question labels and hints, use **Insert form answer** to choose an earlier question by its form title and label. The picker inserts `{{forms.context.reason}}` at the cursor; no expression or code is required. Form and field variable names can be inspected in the form builder.

For example, approval `instructions` can be `Please review this purpose: {{forms.context.reason}}`, and a later notification `message` can be `Your request for {{forms.context.reason}} has been reviewed.` Reviewers see resolved instructions alongside the request. Later form text uses the original request's submitted answers. Configure example answers under **Test this workflow** to preview resolved text and inspect the variables; form preview uses those example answers for earlier steps.

The request-detail API returns a flat `items[].variables` object, and workflow simulation returns the same `variables` object, for example:

```json
{
  "forms.context.reason": "Project Atlas",
  "forms.context.sensitive": false,
  "forms.context.days": 0
}
```

Numbers and booleans retain their types in this object and in conditions. Text interpolation displays booleans as Yes/No and preserves zero. An unanswered optional field or a skipped form has no variable value and renders as empty text; missing values never match a condition. Values belong to the individual request item, not other recipients or workflow runs.

Only earlier forms may be referenced. Unknown, malformed, forward and self-references are rejected on save and test; renaming a form/field or moving a source later requires updating its references. Interpolation is literal, with no JavaScript, property traversal or recursive evaluation of submitted answers. It does not choose approvers or recipients, alter permissions, prefill answer fields, or write identity/application attributes. Rendered notification titles/form titles are limited to 200 characters, messages/instructions to 8,000, question labels to 500, and hints to 2,000; longer expansions are truncated. Source text retains its existing configuration limits.

## Process answers with conditions

In a step's **When should this step run?** settings, choose a field from an earlier form and compare its typed answer using Equals or Does not equal. For example, always ask the manager, then ask security reviewers in parallel only when **Sensitive data = Yes**. Multiple consecutive approval steps combine reviews, while each step can use its own approval mode.

A false condition skips that step. Missing answers, including those from skipped forms, never match either comparison. Skipped steps are recorded separately from completed steps in administrator request insight. Conditions cannot point forward, form cycles are not supported, and an unconditional approval is always required. This is an ordered workflow with conditional steps, not arbitrary concurrent branches containing sub-workflows.

## Configuration and testing API

All operations use the canonical `/api/v1` API and are also discoverable through MCP, with the same authorization and validation. Configuration and simulation require tenant administration. Operation discovery and OpenAPI include nested schemas with variable syntax, examples and rules for every supported template field, plus complete operation request examples. MCP clients can call `workflow_guide` with `task: "configure-access-workflows"` for the same configuration and testing sequence.

| Method and path | Purpose |
| --- | --- |
| `GET /access-request-admin/workflows` | Read workflows |
| `POST /access-request-admin/workflows` | Create workflow with `name`, `steps`, optional `active` |
| `POST /access-request-admin/workflows/:id` | Update using the current `version` |
| `POST /access-request-admin/bindings` | Bind a workflow to grant/remove targets |
| `POST /access-request-admin/workflow-test` | Validate a draft and simulate its path with form answers |
| `GET /access-requests/form-tasks?offset=0` | Current requester's pending form items, 20 per page, `hasMore` |
| `POST /access-requests/items/:id/form` | Submit `{ "stepIndex": 0, "answers": { ... } }` |

A workflow example (use as the body for create or test):

```json
{
  "name": "Project access",
  "steps": [
    { "type": "form", "form": {
      "key": "context", "title": "Project context",
      "fields": [
        { "key": "reason", "label": "Why do you need access?", "type": "textarea", "required": true },
        { "key": "sensitive", "label": "Sensitive data?", "type": "checkbox", "required": true }
      ]
    } },
    { "type": "approval", "mode": "serial", "approvers": [{ "type": "manager" }],
      "instructions": "Review the purpose: {{forms.context.reason}}" },
    { "type": "approval", "mode": "parallel", "parallelPolicy": "all",
      "approvers": [{ "type": "targetOwner" }],
      "when": { "form": "context", "field": "sensitive", "operator": "equals", "value": true }
    },
    { "type": "notification", "recipients": [{ "type": "requester" }],
      "message": "Your request for {{forms.context.reason}} has been reviewed." }
  ]
}
```

For `workflow-test`, add `"forms": { "context": { "reason": "Project Atlas", "sensitive": false } }`. The returned `trace` reports zero-based step indexes and `completed`, `approval required`, `skipped`, or `awaiting form`. `complete` means the simulation reached the end. Reached steps include resolved `title`/`message`, approval `instructions`, or rendered `form` definitions in the trace. It assumes approvals succeed, uses the runtime's answer validation and condition evaluator, and makes no writes. It does not resolve actual approvers, test email delivery or prove provisioning success. Use real request submission, form submission and approval decision endpoints for end-to-end tests in an isolated tenant.

## Verification and rollout

Apply migration `1790000009000-workflow-forms` before running the updated API. Existing items gain empty form-response and skipped-step collections. No existing workflow requires conversion.

Focused tests: `npm run test -w @identitybox/api -- test/access-requests/workflow-forms.test.ts test/access-requests/workflow-workgroups.test.ts`.

For a reproducible live API/browser check, run `node marketing/scripts/capture-workflow.cjs` with local administrative/application database URLs and the frontend at localhost:5173. It follows the isolated marketing database workflow, creates synthetic requests, exercises forms and serial/parallel approvals through real HTTP, and verifies the authenticated John Doe editor at desktop/mobile sizes. It creates synthetic records in `identitybox_marketing_screenshots`; no real tenant or external provider is used. It does not run external connector provisioning or email delivery.

## Request removal from identity access

Select role assignments and directly assigned entitlements in an identity's Access
view, then choose **Request removal**. Selections across pages and tabs carry into
**Request access → Remove access**, with the identity and eligible assignments
preselected for review. No request is submitted by navigation. Automatic role
assignments and access inherited only through roles must be changed at their source.
Selecting an entitlement removes its selected direct grants; independent role
grants remain effective. The recipient policy and assignment eligibility are
rechecked by the server when submitting.

A **Default access removal (no approvals)** workflow is available for unbound
removal targets. Existing tenants receive it through migration; new tenants get
it when first using removal. Explicit target bindings take precedence, including
inactive workflows, which block removal rather than falling back. Grants still require an unconditional approval and notification. Immediate removal approves the request
and queues normal fulfillment; it does not claim target access is already removed.
