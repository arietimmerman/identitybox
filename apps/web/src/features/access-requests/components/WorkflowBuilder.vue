<script setup lang="ts">
import WorkflowTextEditor from './WorkflowTextEditor.vue';
import {
  workflowVariables,
  resolvedWorkflowForm,
} from '../../../../../api/src/contracts/workflow-variables';
import WorkflowCanvas from './WorkflowCanvas.vue';
import WorkflowFormBuilder from './WorkflowFormBuilder.vue';
import WorkflowFormFields from './WorkflowFormFields.vue';
import type { WorkflowForm, StepCondition, FormAnswers } from '../workflow';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { computed, nextTick, ref, useId, watch } from 'vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import IdentitySelector from '../../../shared/components/IdentitySelector.vue';
import type { Approver, Recipient, Workflow, WorkflowStep } from '../workflow';
type Participant = { key: number; type: Approver['type'] | Recipient['type']; identityId: string };
type DraftStep = {
  key: number;
  type: 'approval' | 'notification' | 'form';
  form: WorkflowForm;
  when?: StepCondition;
  mode: 'serial' | 'parallel';
  parallelPolicy: 'all' | 'first';
  people: Participant[];
  title: string;
  message: string;
  instructions: string;
};
const props = defineProps<{
  workflows: Workflow[];
  request: ApiRequest;
}>();
const emit = defineEmits<{ saved: [workflow: Workflow] }>();
const id = useId();
let key = 0;
const approvalOptions = [
  { value: 'subjectOwner', label: 'Accountable owner of the identity receiving access' },
  { value: 'targetOwner', label: 'Owner of the requested access' },
  { value: 'manager', label: 'Manager of the person receiving access' },
  { value: 'identity', label: 'Choose a specific person' },
  { value: 'workgroup', label: 'Choose a workgroup' },
];
const notificationOptions = [
  { value: 'requester', label: 'Person who submitted the request' },
  { value: 'subject', label: 'Person receiving access' },
  { value: 'approvers', label: 'Approvers from earlier steps' },
  { value: 'identity', label: 'Choose a specific person' },
  { value: 'workgroup', label: 'Choose a workgroup' },
];
function participant(type: Participant['type'], identityId = ''): Participant {
  return { key: ++key, type, identityId };
}
function draft(step: WorkflowStep): DraftStep {
  return {
    key: ++key,
    type: step.type,
    instructions: step.type === 'approval' ? (step.instructions ?? '') : '',
    form:
      step.type === 'form'
        ? JSON.parse(JSON.stringify(step.form))
        : {
            key: `form_${key}`,
            title: 'Additional information',
            fields: [
              {
                key: 'reason',
                label: 'Why is this access needed?',
                type: 'textarea',
                required: true,
              },
            ],
          },
    when: step.when ? { ...step.when } : undefined,
    mode: step.type === 'approval' ? step.mode : 'serial',
    parallelPolicy: step.type === 'approval' ? (step.parallelPolicy ?? 'all') : 'all',
    people: (step.type === 'approval'
      ? step.approvers
      : step.type === 'notification'
        ? step.recipients
        : []
    ).map((person) => participant(person.type, person.identityId ?? person.workgroupId)),
    title: step.type === 'notification' ? (step.title ?? '') : '',
    message: step.type === 'notification' ? (step.message ?? '') : '',
  };
}
function defaults() {
  return [
    draft({ type: 'approval', mode: 'serial', approvers: [{ type: 'targetOwner' }] }),
    draft({
      type: 'notification',
      recipients: [{ type: 'requester' }, { type: 'subject' }],
      title: 'Access request update',
      message: 'Your access request has been reviewed.',
    }),
  ];
}
const editing = ref<Workflow | null>(null),
  visible = ref(!props.workflows.length),
  name = ref('Standard access approval'),
  active = ref(true),
  steps = ref<DraftStep[]>(defaults());
const selectedStep = ref<number | null>(null),
  settingsOpen = ref(false);
const overviewOpen = ref(false);
const inspector = ref<HTMLElement | null>(null);
const shownSteps = computed(() =>
  steps.value
    .map((step, index) => ({ step, index }))
    .filter(({ step }) => selectedStep.value === step.key),
);
const participantNames = ref<Record<string, string>>({});
watch(
  () =>
    JSON.stringify(
      steps.value.flatMap((step) =>
        step.people.filter((p) => p.identityId).map((p) => ({ id: p.identityId, kind: p.type })),
      ),
    ),
  async (value, _previous, onCleanup) => {
    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });
    const references = [
      ...new Map(
        (JSON.parse(value) as { id: string; kind: string }[]).map((p) => [p.id, p]),
      ).values(),
    ].filter((p) => !participantNames.value[p.id]);
    for (let offset = 0; offset < references.length && !cancelled; offset += 6) {
      await Promise.all(
        references.slice(offset, offset + 6).map(async (p) => {
          try {
            const person = await props.request<{ displayName: string }>(
              `workgroups/selector-options/${p.kind}/${encodeURIComponent(p.id)}`,
            );
            if (!cancelled) participantNames.value[p.id] = person.displayName;
          } catch {
            /* Keep the reference selectable when its label cannot be read. */
          }
        }),
      );
    }
  },
);
async function openStep(stepKey: number) {
  overviewOpen.value = false;
  selectedStep.value = stepKey;
  await nextTick();
  if (inspector.value) inspector.value.scrollTop = 0;
  document.getElementById(`${id}-step-${stepKey}`)?.focus({ preventScroll: true });
}
async function toggleOverview(open: boolean) {
  overviewOpen.value = open;
  settingsOpen.value = open;
  await nextTick();
  (open ? nameInput.value : document.getElementById(`${id}-overview-toggle`))?.focus({
    preventScroll: true,
  });
}
async function showFlow() {
  const previous = selectedStep.value;
  selectedStep.value = null;
  await nextTick();
  document
    .getElementById(`${id}-canvas-${steps.value.findIndex((s) => s.key === previous)}`)
    ?.focus({ preventScroll: true });
}
function stepHasIssue(step: DraftStep) {
  if (step.type === 'form') return !step.form.title.trim() || !step.form.fields.length;
  return (
    !step.people.length ||
    step.people.some(
      (person) => ['identity', 'workgroup'].includes(person.type) && !person.identityId,
    )
  );
}
async function reviewIssues() {
  const invalid = steps.value.find(stepHasIssue);
  if (!name.value.trim() || !invalid) {
    selectedStep.value = null;
    settingsOpen.value = !name.value.trim();
    overviewOpen.value = settingsOpen.value;
    await nextTick();
    (settingsOpen.value ? nameInput.value : document.getElementById(`${id}-flow-heading`))?.focus();
  } else {
    await openStep(invalid.key);
    inspector.value?.scrollIntoView({ block: 'nearest' });
  }
}
const saving = ref(false),
  attempted = ref(false),
  error = ref(''),
  notice = ref(''),
  announcement = ref(''),
  pendingSwitch = ref<Workflow | 'new' | 'close' | null>(null);
const removed = ref<{ step: DraftStep; index: number } | null>(null),
  validation = ref<HTMLDivElement>(),
  nameInput = ref<HTMLInputElement>();
function payload(): WorkflowStep[] {
  return steps.value.map((step) => {
    if (step.type === 'form')
      return { type: 'form', form: step.form, ...(step.when ? { when: step.when } : {}) };
    const people = step.people.map((person) => ({
      type: person.type,
      ...(person.type === 'identity' ? { identityId: person.identityId } : {}),
      ...(person.type === 'workgroup' ? { workgroupId: person.identityId } : {}),
    }));
    return step.type === 'approval'
      ? {
          ...(step.when ? { when: step.when } : {}),
          type: 'approval',
          ...(step.instructions ? { instructions: step.instructions } : {}),
          mode: step.mode,
          ...(step.mode === 'parallel' ? { parallelPolicy: step.parallelPolicy } : {}),
          approvers: people as Approver[],
        }
      : {
          ...(step.when ? { when: step.when } : {}),
          type: 'notification',
          recipients: people as Recipient[],
          title: step.title,
          message: step.message,
        };
  });
}
const snapshot = computed(() =>
  JSON.stringify({ name: name.value, active: active.value, steps: payload() }),
);
const savedSnapshot = ref(snapshot.value);
const dirty = computed(() => snapshot.value !== savedSnapshot.value);
const issues = computed(() => {
  const result: string[] = [];
  if (!name.value.trim()) result.push('Enter a workflow name.');
  if (!steps.value.some((step) => step.type === 'approval' && !step.when))
    result.push('Keep at least one approval step set to Always.');
  if (!steps.value.some((step) => step.type === 'notification'))
    result.push('Add at least one notification step.');
  steps.value.forEach((step, index) => {
    if (step.type === 'form') {
      if (stepHasIssue(step)) result.push(`Step ${index + 1}: add a form title and questions.`);
      return;
    }
    if (!step.people.length)
      result.push(
        `Step ${index + 1}: add at least one ${step.type === 'approval' ? 'approver' : 'recipient'}.`,
      );
    if (
      step.people.some(
        (person) => ['identity', 'workgroup'].includes(person.type) && !person.identityId,
      )
    )
      result.push(`Step ${index + 1}: select a person or workgroup for each specific entry.`);
  });
  return result;
});
const missingSteps = computed(
  () =>
    !steps.value.some((step) => step.type === 'approval') ||
    !steps.value.some((step) => step.type === 'notification'),
);
function summary(step: DraftStep) {
  if (step.type === 'notification')
    return `Notify ${step.people.length} ${step.people.length === 1 ? 'recipient group or person' : 'recipient groups or people'}, then continue.`;
  if (step.mode === 'serial')
    return 'Ask each approver in the order below. Everyone must approve; a rejection stops the request.';
  return step.parallelPolicy === 'all'
    ? 'Ask everyone at the same time. Everyone must approve; a rejection stops the request.'
    : 'Ask everyone at the same time. The first response decides: approval continues the workflow; rejection stops the request.';
}
async function switchEditor(target: Workflow | 'new' | 'close', discard = false) {
  if (visible.value && dirty.value && !discard) {
    pendingSwitch.value = target;
    return;
  }
  selectedStep.value = null;
  settingsOpen.value = target === 'new';
  overviewOpen.value = settingsOpen.value;
  pendingSwitch.value = null;
  removed.value = null;
  attempted.value = false;
  error.value = '';
  notice.value = '';
  if (target === 'close') {
    visible.value = false;
    return;
  }
  editing.value = target === 'new' ? null : target;
  name.value = target === 'new' ? 'Standard access approval' : target.name;
  active.value = target === 'new' ? true : target.active;
  steps.value = target === 'new' ? defaults() : target.steps.map(draft);
  savedSnapshot.value = snapshot.value;
  visible.value = true;
  await nextTick();
  (settingsOpen.value ? nameInput.value : document.getElementById(`${id}-flow-heading`))?.focus();
}
function nextFormKey() {
  let candidate: string;
  do {
    candidate = `form_${++key}`;
  } while (steps.value.some((step) => step.type === 'form' && step.form.key === candidate));
  return candidate;
}
async function addStep(type: DraftStep['type'], at = steps.value.length) {
  if (steps.value.length >= 30) return;
  const step = draft(
    type === 'approval'
      ? { type, mode: 'serial', approvers: [{ type: 'manager' }] }
      : type === 'form'
        ? {
            type,
            form: {
              key: nextFormKey(),
              title: 'Additional information',
              fields: [
                {
                  key: 'reason',
                  label: 'Why is this access needed?',
                  type: 'textarea',
                  required: true,
                },
              ],
            },
          }
        : { type, recipients: [{ type: 'requester' }] },
  );
  steps.value.splice(at, 0, step);
  announcement.value = `${type === 'approval' ? 'Approval' : 'Notification'} step added at position ${steps.value.length}.`;
  await openStep(step.key);
}
function moveStep(index: number, direction: number) {
  const target = index + direction;
  if (target < 0 || target >= steps.value.length) return;
  const step = steps.value.splice(index, 1)[0];
  steps.value.splice(target, 0, step);
  announcement.value = `Step moved to position ${target + 1}.`;
}
async function removeStep(index: number) {
  selectedStep.value = null;
  removed.value = { step: steps.value.splice(index, 1)[0], index };
  announcement.value = 'Step removed. Use Undo to restore it.';
  await nextTick();
  document.getElementById(`${id}-undo`)?.focus();
}
function undo() {
  if (!removed.value || steps.value.length >= 30) return;
  steps.value.splice(Math.min(removed.value.index, steps.value.length), 0, removed.value.step);
  removed.value = null;
  announcement.value = 'Step restored.';
}
function movePerson(step: DraftStep, index: number, direction: number) {
  const person = step.people.splice(index, 1)[0];
  step.people.splice(index + direction, 0, person);
  announcement.value = `Approver moved to position ${index + direction + 1}.`;
}
const testForms = ref<Record<string, FormAnswers>>({}),
  testing = ref(false),
  testError = ref('');
const testResult = ref<
  {
    index: number;
    type: string;
    status: string;
    title?: string;
    message?: string;
    instructions?: string;
    form?: WorkflowForm;
  }[]
>([]);
const testVariables = ref<Record<string, string | number | boolean>>({});
const previewResponses = computed(() =>
  Object.fromEntries(
    Object.entries(testForms.value).map(([key, answers]) => [
      key,
      { answers, submittedAt: '', submittedBy: 'preview' },
    ]),
  ),
);
watch(
  [snapshot, testForms],
  () => {
    testResult.value = [];
    testVariables.value = {};
    testError.value = '';
  },
  { deep: true },
);
function earlierForms(index: number) {
  return steps.value
    .slice(0, index)
    .filter((s) => s.type === 'form')
    .map((s) => s.form);
}
function setCondition(step: DraftStep, value: string) {
  if (!value) {
    step.when = undefined;
    return;
  }
  const [form, field] = value.split('.');
  const f = steps.value
    .find((s) => s.type === 'form' && s.form.key === form)
    ?.form.fields.find((f) => f.key === field);
  step.when = {
    form,
    field,
    operator: 'equals',
    value: f?.type === 'checkbox' ? true : f?.type === 'number' ? 0 : (f?.options?.[0] ?? ''),
  };
}
function conditionForm(step: DraftStep): WorkflowForm | undefined {
  const field = steps.value
    .find((s) => s.type === 'form' && s.form.key === step.when?.form)
    ?.form.fields.find((f) => f.key === step.when?.field);
  return field
    ? { key: 'condition', title: 'Value', fields: [{ ...field, label: 'Answer', required: true }] }
    : undefined;
}
async function testWorkflow() {
  testing.value = true;
  testError.value = '';
  testResult.value = [];
  testVariables.value = {};
  try {
    const result = await props.request<{
      trace: typeof testResult.value;
      variables: typeof testVariables.value;
    }>(
      'access-request-admin/workflow-test',
      { name: name.value, steps: payload(), forms: testForms.value },
      'POST',
    );
    testResult.value = result.trace;
    testVariables.value = result.variables;
  } catch (e) {
    testError.value = e instanceof Error ? e.message : 'Unable to test workflow';
  } finally {
    testing.value = false;
  }
}

async function save() {
  attempted.value = true;
  error.value = '';
  notice.value = '';
  if (issues.value.length) {
    await nextTick();
    validation.value?.focus();
    return;
  }
  saving.value = true;
  try {
    const workflow = await props.request<Workflow>(
      editing.value
        ? `access-request-admin/workflows/${encodeURIComponent(editing.value.id)}`
        : 'access-request-admin/workflows',
      {
        name: name.value.trim(),
        active: active.value,
        steps: payload(),
        ...(editing.value ? { version: editing.value.version } : {}),
      },
      'POST',
    );
    const wasEditing = !!editing.value;
    editing.value = workflow;
    name.value = workflow.name;
    active.value = workflow.active;
    steps.value = workflow.steps.map(draft);
    savedSnapshot.value = snapshot.value;
    selectedStep.value = null;
    removed.value = null;
    pendingSwitch.value = null;
    attempted.value = false;
    emit('saved', workflow);
    notice.value = wasEditing
      ? 'Workflow saved. Requests already in progress keep their existing workflow.'
      : 'Workflow created. Assign it to roles or authorizations in the Requestable catalog tab.';
  } catch (e) {
    error.value =
      e instanceof Error ? e.message : 'Unable to save the workflow. Your changes are still here.';
  } finally {
    saving.value = false;
  }
}
</script>
<template>
  <section class="card my-3" aria-labelledby="workflow-heading">
    <div class="d-flex flex-wrap align-items-start justify-content-between gap-3 p-3 p-md-4">
      <div>
        <h2 class="fs-5 mb-3" id="workflow-heading">
          Approval workflows
          <span class="badge rounded-pill text-bg-secondary ms-2">{{ workflows.length }}</span>
        </h2>
        <p>
          Build a clear path from request to approval. Collect information, combine reviews and keep
          people informed.
        </p>
      </div>
      <AppButton :disabled="saving" @click="switchEditor('new')" label="＋ New workflow" />
    </div>
    <div
      v-if="workflows.length && !visible"
      class="d-grid gap-2 px-3 px-md-4 pb-4"
      aria-label="Saved workflows"
    >
      <article
        v-for="workflow in workflows"
        :key="workflow.id"
        class="d-flex flex-wrap align-items-center gap-3 p-3 border rounded"
      >
        <div class="flex-grow-1 text-break">
          <strong>{{ workflow.name }}</strong
          ><small class="d-block text-body-secondary mt-1"
            >{{ workflow.steps.length }} steps ·
            {{ workflow.steps.filter((step) => step.type === 'approval').length }} approval
            {{
              workflow.steps.filter((step) => step.type === 'approval').length === 1
                ? 'step'
                : 'steps'
            }}</small
          >
        </div>
        <StatusBadge :status="workflow.active ? 'Active' : 'Inactive'" />
        <AppButton
          :disabled="saving"
          :aria-label="`Edit ${workflow.name}`"
          @click="switchEditor(workflow)"
          label="Edit"
        />
      </article>
    </div>
    <div v-if="pendingSwitch" class="alert alert-warning m-3" role="alert">
      <strong>You have unsaved changes.</strong>
      <p>
        Discard them to
        {{
          pendingSwitch === 'close'
            ? 'close the editor'
            : pendingSwitch === 'new'
              ? 'start a new workflow'
              : `edit ${pendingSwitch.name}`
        }}?
      </p>
      <div class="d-flex flex-wrap gap-2">
        <AppButton
          :disabled="saving"
          @click="pendingSwitch = null"
          label="Keep editing"
        /><AppButton
          :disabled="saving"
          @click="switchEditor(pendingSwitch!, true)"
          variant="primary"
          label="Discard changes"
        />
      </div>
    </div>
    <form v-if="visible" class="border-top" novalidate @submit.prevent="save">
      <div class="d-flex flex-wrap align-items-start justify-content-between gap-3 p-3 p-md-4">
        <div class="workflow-title">
          <div class="small text-uppercase fw-semibold text-body-secondary">
            {{ editing ? 'EDIT WORKFLOW' : 'NEW WORKFLOW' }}
          </div>
          <h3 class="fs-5 text-truncate" :title="name">{{ name || 'Untitled workflow' }}</h3>
        </div>
        <AppButton :disabled="saving" @click="switchEditor('close')" label="← All workflows" />
      </div>
      <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
      <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
      <fieldset
        class="border-0 px-3 px-md-4 pb-4"
        :disabled="saving"
        aria-label="Workflow settings"
      >
        <div class="d-flex align-items-center justify-content-between gap-2 mb-2">
          <h3 class="fs-6 mb-0" :id="`${id}-flow-heading`" tabindex="-1">Access request flow</h3>
          <span class="small text-body-secondary">{{ steps.length }} / 30 steps</span>
        </div>
        <div
          class="workflow-workspace"
          :class="{ 'editing-step': selectedStep !== null, 'overview-open': overviewOpen }"
        >
          <div class="workflow-map">
            <button
              type="button"
              class="btn btn-light m-2 compact-control"
              :id="`${id}-overview-toggle`"
              @click="toggleOverview(true)"
            >
              Workflow settings
            </button>
            <WorkflowCanvas
              :steps="payload()"
              :id-prefix="id"
              :participant-names="participantNames"
              :selected="steps.findIndex((s) => s.key === selectedStep)"
              :disabled="saving"
              @select="openStep(steps[$event].key)"
              @insert="(index, type) => addStep(type, index)"
            />
          </div>
          <section
            ref="inspector"
            class="workflow-inspector border rounded"
            aria-label="Workflow configuration"
          >
            <div v-if="selectedStep === null" class="p-3">
              <button
                type="button"
                class="btn btn-light mb-3 compact-control"
                @click="toggleOverview(false)"
              >
                ← Back to flow
              </button>
              <h4 class="fs-6">Workflow overview</h4>
              <p class="small text-body-secondary">
                Select a step in the flow to edit its settings.
              </p>
              <details
                class="border rounded p-3 bg-body-tertiary my-3"
                :open="settingsOpen"
                @toggle="settingsOpen = ($event.target as HTMLDetailsElement).open"
              >
                <summary>
                  Workflow settings
                  <span>{{ active ? 'Active' : 'Inactive' }} · Name and availability</span>
                </summary>
                <div class="d-flex flex-column flex-lg-row align-items-lg-center gap-3 pt-3">
                  <label class="form-label d-block flex-grow-1 mb-0"
                    >Workflow name <span>(required)</span
                    ><input
                      class="form-control mt-2"
                      ref="nameInput"
                      v-model="name"
                      required
                      maxlength="120"
                      placeholder="For example, Manager approval for standard access"
                      :aria-invalid="attempted && !name.trim()" /></label
                  ><label class="d-flex align-items-start gap-2 mb-0"
                    ><input
                      v-model="active"
                      class="form-check-input flex-shrink-0"
                      type="checkbox"
                    /><span
                      ><strong>Active</strong
                      ><small class="d-block text-body-secondary mt-1"
                        >Available to assign to requestable access. Inactive workflows cannot start
                        new requests.</small
                      ></span
                    ></label
                  >
                </div>
              </details>
              <div class="d-flex flex-wrap align-items-center gap-2 border rounded p-3 my-3">
                <span>Add a step</span
                ><AppButton
                  :disabled="steps.length >= 30"
                  @click="addStep('approval')"
                  label="＋ Approval"
                /><AppButton
                  :disabled="steps.length >= 30"
                  @click="addStep('notification')"
                  label="＋ Notification"
                /><AppButton
                  :disabled="steps.length >= 30"
                  @click="addStep('form')"
                  label="＋ Request information"
                />
              </div>
              <p v-if="missingSteps" class="form-text mt-2">
                A workflow needs at least one approval step and one notification step.
              </p>
              <div
                class="d-flex align-items-start gap-3 border rounded p-3 mt-3 bg-success-subtle text-success-emphasis"
              >
                <span aria-hidden="true">✓</span>
                <div>
                  <strong>Continue to fulfillment</strong
                  ><small class="d-block text-body-secondary mt-1"
                    >After approval, the requested grant or removal proceeds to fulfillment.
                    Completion and source verification are tracked separately. A rejection stops the
                    workflow.</small
                  >
                </div>
              </div>
            </div>
            <article v-for="{ step, index } in shownSteps" :key="step.key">
              <div class="p-2 border-bottom">
                <AppButton @click="showFlow" label="← Back to flow" />
              </div>
              <div
                class="d-flex flex-wrap align-items-center gap-3 bg-body-tertiary border-bottom p-3"
              >
                <span
                  class="rounded-circle bg-primary-subtle text-primary-emphasis fw-semibold px-2 py-1 flex-shrink-0"
                  aria-hidden="true"
                  >{{ index + 1 }}</span
                >
                <div>
                  <h4 class="fs-6 mb-0" :id="`${id}-step-${step.key}`" tabindex="-1">
                    {{
                      step.type === 'approval'
                        ? 'Approval'
                        : step.type === 'form'
                          ? 'Request information'
                          : 'Notification'
                    }}
                  </h4>
                  <p>
                    {{
                      step.type === 'approval'
                        ? 'Decide who reviews this request.'
                        : step.type === 'form'
                          ? 'Ask the requester for information before continuing.'
                          : 'Send an update at this point in the workflow.'
                    }}
                  </p>
                </div>
                <div class="d-flex flex-wrap gap-2 ms-auto">
                  <AppButton
                    :disabled="index === 0"
                    :aria-label="`Move step ${index + 1} up`"
                    @click="moveStep(index, -1)"
                    label="↑"
                  /><AppButton
                    :disabled="index === steps.length - 1"
                    :aria-label="`Move step ${index + 1} down`"
                    @click="moveStep(index, 1)"
                    label="↓"
                  /><AppButton
                    :aria-label="`Remove step ${index + 1}`"
                    @click="removeStep(index)"
                    label="Remove"
                  />
                </div>
              </div>
              <div class="p-3 p-md-4">
                <WorkflowFormBuilder
                  v-if="step.type === 'form'"
                  v-model="step.form"
                  :variables="workflowVariables(payload(), index)"
                  :responses="previewResponses"
                />
                <template v-else>
                  <div v-if="step.type === 'approval'" class="workflow-approval-options">
                    <FormField
                      label="How should approvals happen?"
                      label-class="form-label d-block flex-grow-1 mb-0"
                      as="select"
                      class="form-select mt-2"
                      v-model="step.mode"
                      ><option value="serial">One at a time, in order</option>
                      <option value="parallel">Everyone at the same time</option></FormField
                    ><label
                      class="form-label d-block flex-grow-1 mb-0"
                      v-if="step.mode === 'parallel'"
                      >When can this step continue?<select
                        class="form-select mt-2"
                        v-model="step.parallelPolicy"
                      >
                        <option value="all">Everyone must approve</option>
                        <option value="first">Use the first response</option>
                      </select></label
                    >
                  </div>
                  <p class="bg-body-tertiary rounded p-3 my-3 small">{{ summary(step) }}</p>
                  <p v-if="step.type === 'approval'" class="small text-body-secondary mb-3">
                    Approvers need an active identity and an enabled, linked login account. The
                    requester and the person receiving access cannot approve their own request.
                  </p>
                  <div class="d-flex align-items-center justify-content-between gap-3 mb-2">
                    <strong>{{ step.type === 'approval' ? 'Approvers' : 'Recipients' }}</strong
                    ><span>{{ step.people.length }} / 20</span>
                  </div>
                  <div
                    v-for="(person, personIndex) in step.people"
                    :key="person.key"
                    class="border rounded p-3 my-3 bg-body"
                  >
                    <div class="d-flex flex-column flex-lg-row align-items-lg-end gap-3 mb-3">
                      <label class="form-label d-block flex-grow-1 mb-0"
                        >{{
                          step.type === 'approval'
                            ? `Approver ${personIndex + 1}`
                            : `Recipient ${personIndex + 1}`
                        }}<select
                          class="form-select mt-2"
                          v-model="person.type"
                          @change="person.identityId = ''"
                        >
                          <option
                            v-for="option in step.type === 'approval'
                              ? approvalOptions
                              : notificationOptions"
                            :key="option.value"
                            :value="option.value"
                          >
                            {{ option.label }}
                          </option>
                        </select></label
                      >
                      <div class="d-flex flex-wrap gap-2 ms-auto">
                        <template v-if="step.type === 'approval' && step.mode === 'serial'"
                          ><AppButton
                            :disabled="personIndex === 0"
                            :aria-label="`Move approver ${personIndex + 1} up in step ${index + 1}`"
                            @click="movePerson(step, personIndex, -1)"
                            label="↑" /><AppButton
                            :disabled="personIndex === step.people.length - 1"
                            :aria-label="`Move approver ${personIndex + 1} down in step ${index + 1}`"
                            @click="movePerson(step, personIndex, 1)"
                            label="↓" /></template
                        ><AppButton
                          :aria-label="`Remove ${step.type === 'approval' ? 'approver' : 'recipient'} ${personIndex + 1} from step ${index + 1}`"
                          @click="step.people.splice(personIndex, 1)"
                          label="Remove"
                        />
                      </div>
                    </div>
                    <IdentitySelector
                      v-if="person.type === 'identity' || person.type === 'workgroup'"
                      v-model="person.identityId"
                      :include-workgroups="true"
                      :model-kind="person.type === 'workgroup' ? 'workgroup' : 'identity'"
                      @select="
                        (selection) => {
                          if (selection) {
                            person.type = selection.kind;
                            participantNames[selection.id] = selection.displayName;
                          }
                        }
                      "
                      :request="request"
                      :label="step.type === 'approval' ? 'Specific approver' : 'Specific recipient'"
                      :title="
                        step.type === 'approval'
                          ? 'Choose an approver'
                          : 'Choose a notification recipient'
                      "
                      :disabled="saving"
                    />
                    <p
                      v-if="
                        attempted &&
                        ['identity', 'workgroup'].includes(person.type) &&
                        !person.identityId
                      "
                      class="text-danger small mt-2"
                    >
                      Select a person or workgroup for this entry.
                    </p>
                    <p v-if="person.type === 'targetOwner'" class="form-text mt-2">
                      Uses the owner of the role or entitlement.
                    </p>
                    <p
                      v-if="person.type === 'workgroup' && step.type === 'approval'"
                      class="form-text mt-2"
                    >
                      Includes eligible members when this step starts. Serial approval asks every
                      member in turn; parallel approval uses the step's everyone or first-response
                      policy.
                    </p>
                    <p
                      v-if="person.type === 'workgroup' && step.type === 'notification'"
                      class="form-text mt-2"
                    >
                      Notifies active workgroup members when this step starts.
                    </p>
                    <p v-if="person.type === 'approvers'" class="form-text mt-2">
                      Includes approvers reached in earlier steps. Place this notification after an
                      approval to notify them.
                    </p>
                  </div>
                  <button
                    type="button"
                    class="btn btn-outline-secondary"
                    :disabled="step.people.length >= 20"
                    @click="
                      step.people.push(
                        participant(step.type === 'approval' ? 'targetOwner' : 'requester'),
                      )
                    "
                  >
                    ＋ Add {{ step.type === 'approval' ? 'approver' : 'recipient' }}
                  </button>
                  <p v-if="attempted && !step.people.length" class="text-danger small mt-2">
                    Add at least one {{ step.type === 'approval' ? 'approver' : 'recipient' }}.
                  </p>
                  <div v-if="step.type === 'approval'" class="border-top mt-3 pt-3">
                    <WorkflowTextEditor
                      v-model="step.instructions"
                      label="Instructions for reviewers"
                      multiline
                      :variables="workflowVariables(payload(), index)"
                      placeholder="Explain what the reviewer should check."
                    />
                  </div>
                  <details v-if="step.type === 'notification'" class="border-top mt-3 pt-3">
                    <summary>
                      Customize notification
                      <span>{{
                        step.title || step.message ? 'Custom content' : 'Standard message'
                      }}</span>
                    </summary>
                    <div class="d-grid gap-3 mt-3">
                      <WorkflowTextEditor
                        v-model="step.title"
                        label="Notification title"
                        :maxlength="200"
                        :variables="workflowVariables(payload(), index)"
                        placeholder="Access request update"
                      />
                      <WorkflowTextEditor
                        v-model="step.message"
                        label="Message"
                        multiline
                        :variables="workflowVariables(payload(), index)"
                        placeholder="Leave blank to use the standard request message."
                      />
                    </div>
                  </details>
                </template>
                <details class="border-top mt-4 pt-3">
                  <summary>When should this step run?</summary>
                  <label class="form-label w-100 mt-3"
                    >Run this step<select
                      class="form-select"
                      :value="step.when ? `${step.when.form}.${step.when.field}` : ''"
                      @change="setCondition(step, ($event.target as HTMLSelectElement).value)"
                    >
                      <option value="">Always</option>
                      <optgroup
                        v-for="form in earlierForms(index)"
                        :key="form.key"
                        :label="form.title"
                      >
                        <option
                          v-for="field in form.fields"
                          :key="field.key"
                          :value="`${form.key}.${field.key}`"
                        >
                          Based on {{ field.label }}
                        </option>
                      </optgroup>
                    </select></label
                  >
                  <template v-if="step.when">
                    <label class="form-label w-100"
                      >Comparison<select v-model="step.when.operator" class="form-select">
                        <option value="equals">Equals</option>
                        <option value="notEquals">Does not equal</option>
                      </select></label
                    >
                    <WorkflowFormFields
                      v-if="conditionForm(step)"
                      :form="conditionForm(step)!"
                      :model-value="{ [step.when.field]: step.when.value }"
                      @update:model-value="step.when!.value = $event[step.when!.field]"
                    />
                    <p class="small text-body-secondary mt-2">
                      Otherwise skip this step. An unanswered field never matches. Keep at least one
                      approval set to Always.
                    </p>
                  </template>
                </details>
                <div class="d-flex justify-content-end border-top mt-4 pt-3">
                  <AppButton @click="showFlow" variant="primary" label="Done · Back to flow" />
                </div>
              </div>
            </article>
          </section>
        </div>
        <div
          v-if="removed"
          class="alert alert-info d-flex flex-wrap justify-content-between align-items-center gap-3 mt-3"
          role="status"
        >
          <span
            >{{ removed.step.type === 'approval' ? 'Approval' : 'Notification' }} step
            removed.</span
          ><AppButton
            :id="`${id}-undo`"
            :disabled="steps.length >= 30"
            @click="undo"
            label="Undo"
          />
        </div>
      </fieldset>
      <div
        v-if="attempted && issues.length"
        ref="validation"
        class="alert alert-danger m-3"
        role="alert"
        tabindex="-1"
      >
        <strong>Check your workflow before saving</strong>
        <ul>
          <li v-for="issue in issues" :key="issue">{{ issue }}</li>
        </ul>
        <AppButton @click="reviewIssues" label="Review settings" />
      </div>

      <details class="mx-4 mb-4 border rounded p-3">
        <summary>Test this workflow</summary>
        <p class="small mt-3">
          Try form answers and inspect the path. Approvals are assumed successful; this test sends
          no messages and changes no access.
        </p>
        <div
          v-for="step in steps.filter((s) => s.type === 'form')"
          :key="step.key"
          class="border rounded p-3 my-3"
        >
          <h4 class="fs-6">{{ step.form.title }}</h4>
          <WorkflowFormFields
            :form="resolvedWorkflowForm(step.form, previewResponses)"
            :model-value="testForms[step.form.key] || {}"
            @update:model-value="testForms[step.form.key] = $event"
          />
        </div>
        <AppButton :disabled="saving || testing" @click="testWorkflow" label="Run test" />
        <p v-if="testError" class="alert alert-danger mt-3" role="alert">{{ testError }}</p>
        <ol v-if="testResult.length" class="mt-3">
          <li v-for="entry in testResult" :key="entry.index">
            Step {{ entry.index + 1 }} · {{ entry.type }} · {{ entry.status }}
            <p v-if="entry.title" class="mb-1 fw-semibold">{{ entry.title }}</p>
            <p
              v-if="entry.message || entry.instructions"
              class="small text-break"
              style="white-space: pre-wrap"
            >
              {{ entry.message || entry.instructions }}
            </p>
            <div v-if="entry.form" class="border rounded p-3 my-2">
              <strong>{{ entry.form.title }}</strong>
              <p>{{ entry.form.description }}</p>
              <ul>
                <li v-for="field in entry.form.fields" :key="field.key">
                  {{ field.label }} <small>{{ field.help }}</small>
                </li>
              </ul>
            </div>
          </li>
        </ol>
        <details v-if="Object.keys(testVariables).length" class="mt-3">
          <summary>Form variables from this test</summary>
          <dl class="small mt-2">
            <template v-for="(value, path) in testVariables" :key="path"
              ><dt>
                <code>{{ path }}</code>
              </dt>
              <dd class="text-break">{{ value }}</dd></template
            >
          </dl>
        </details>
      </details>
      <div
        class="sticky-bottom d-flex flex-wrap align-items-center gap-2 border-top p-3 bg-body-tertiary"
      >
        <span class="small text-body-secondary me-auto" role="status">{{
          saving
            ? 'Saving workflow…'
            : dirty
              ? 'You have unsaved changes.'
              : editing
                ? 'All changes saved.'
                : 'Ready to customize.'
        }}</span
        ><AppButton
          :disabled="saving || !dirty"
          @click="switchEditor(editing || 'new', true)"
          label="Discard changes"
        /><AppButton
          :disabled="saving || (!!editing && !dirty)"
          type="submit"
          variant="primary"
          :label="saving ? 'Saving…' : editing ? 'Save workflow' : 'Create workflow'"
        />
      </div>
      <p class="small text-body-secondary px-3 py-3 mb-0">
        Changes apply to new requests. Requests already in progress keep the workflow they started
        with.
      </p>
    </form>
    <div v-else-if="!workflows.length" class="text-center text-body-secondary p-4 p-md-5">
      <h3 class="fs-5 text-break">No workflows yet</h3>
      <p>Create a workflow to decide how access requests are reviewed.</p>
      <AppButton @click="switchEditor('new')" variant="primary" label="Create a workflow" />
    </div>
    <span class="visually-hidden" role="status" aria-live="polite">{{ announcement }}</span>
  </section>
</template>
<style scoped>
.workflow-title {
  min-width: 0;
  flex: 1;
}
.workflow-workspace {
  container: workflow / inline-size;
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  grid-template-rows: minmax(0, 1fr);
  gap: 1rem;
  height: clamp(18rem, 64svh, 52rem);
}
.workflow-map,
.workflow-inspector {
  min-width: 0;
  overflow: auto;
  scrollbar-gutter: stable;
  overflow-wrap: anywhere;
}
.workflow-map {
  border: 1px solid var(--bs-border-color);
  border-radius: var(--bs-border-radius);
  background: radial-gradient(var(--bs-border-color) 1px, transparent 1px) center / 18px 18px;
}
.workflow-inspector {
  container-type: inline-size;
}
.workflow-approval-options {
  display: grid;
  gap: 1rem;
}
@container (min-width: 32rem) {
  .workflow-approval-options {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.compact-control {
  display: none;
}
@container workflow (max-width: 48rem) {
  .compact-control {
    display: inline-block;
  }
  .workflow-inspector,
  .workflow-map {
    grid-column: 1 / -1;
    grid-row: 1;
  }
  .workflow-workspace:not(.editing-step):not(.overview-open) .workflow-inspector,
  .overview-open .workflow-map,
  .editing-step .workflow-map {
    display: none;
  }
}
</style>
