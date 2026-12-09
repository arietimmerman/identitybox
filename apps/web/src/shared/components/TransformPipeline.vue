<script setup lang="ts">
import AppButton from './AppButton.vue';
import AccountAttributeInput from './AccountAttributeInput.vue';
import { computed, nextTick, ref, useId } from 'vue';
import type { Transform, AttributeMapping } from '../../../../api/src/platform/transforms/core';
type Trace = { step: number; input: unknown; output: unknown };
const props = defineProps<{
  modelValue: Transform[];
  inputs?: AttributeMapping['inputs'];
  disabled?: boolean;
  compact?: boolean;
  traces?: Trace[];
  context?: string;
  automaticInputs?: boolean;
  inputOptions?: { label: string; path: string[] }[];
  sourceFree?: boolean;
  outputLabel?: string;
  saveHint?: string;
}>();
const emit = defineEmits<{
  'update:modelValue': [Transform[]];
  'update:inputs': [NonNullable<AttributeMapping['inputs']>];
}>();
const dialog = ref<HTMLDialogElement>();
const titleId = useId();
function openEditor() {
  active.value = props.modelValue.length ? 0 : -1;
  choosing.value = !props.modelValue.length;
  dialog.value?.showModal();
}
function closeEditor() {
  dialog.value?.close();
}
const active = ref(-1),
  choosing = ref(false),
  query = ref('');
const operations: { op: Transform['op']; label: string; group: string; description: string }[] = [
  {
    op: 'static',
    label: 'Static value',
    group: 'Inputs',
    description:
      'Set fixed text regardless of the input. No starting attribute is needed. Add a conversion step for a number or boolean.',
  },
  {
    op: 'trim',
    label: 'Trim whitespace',
    group: 'Text',
    description: 'Remove whitespace at the start and end.',
  },
  { op: 'lowercase', label: 'Lowercase', group: 'Text', description: 'Convert text to lowercase.' },
  { op: 'uppercase', label: 'Uppercase', group: 'Text', description: 'Convert text to uppercase.' },
  {
    op: 'replace',
    label: 'Replace text',
    group: 'Text',
    description: 'Replace all occurrences of literal text.',
  },
  { op: 'prefix', label: 'Add prefix', group: 'Text', description: 'Add text at the beginning.' },
  { op: 'suffix', label: 'Add suffix', group: 'Text', description: 'Add text at the end.' },
  {
    op: 'split',
    label: 'Split into list',
    group: 'Lists',
    description: 'Split text using a separator.',
  },
  { op: 'join', label: 'Join list', group: 'Lists', description: 'Join a list of text values.' },
  {
    op: 'unique',
    label: 'Remove duplicates',
    group: 'Lists',
    description: 'Keep each distinct list value once.',
  },
  {
    op: 'filterEmpty',
    label: 'Remove empty values',
    group: 'Lists',
    description: 'Remove null, empty and blank text from a list.',
  },
  {
    op: 'joinFields',
    label: 'Join fields',
    group: 'Inputs',
    description: 'Combine selected named inputs into one value.',
  },
  {
    op: 'number',
    label: 'Convert to number',
    group: 'Conversion',
    description: 'Convert numeric text to a number.',
  },
  {
    op: 'boolean',
    label: 'Convert to boolean',
    group: 'Conversion',
    description: 'Convert true / false text to a boolean.',
  },
  {
    op: 'text',
    label: 'Convert to text',
    group: 'Conversion',
    description: 'Convert a number or boolean to text.',
  },
  {
    op: 'default',
    label: 'Default value',
    group: 'Defaults',
    description: 'Use a value when the input is null or empty.',
  },
  {
    op: 'lookup',
    label: 'Lookup table',
    group: 'Defaults',
    description: 'Translate exact text values; keep unmatched values.',
  },
  {
    op: 'javascript',
    label: 'Custom JavaScript',
    group: 'Advanced',
    description: 'Write a custom function with a two-second limit.',
  },
];
const filtered = computed(() =>
  operations.filter((item) =>
    (item.label + item.group).toLowerCase().includes(query.value.toLowerCase()),
  ),
);
function label(op: string) {
  return operations.find((item) => item.op === op)?.label ?? op;
}
async function add(op: Transform['op']) {
  const step: Transform = { op };
  if (
    ['split', 'join', 'joinFields', 'static', 'default', 'prefix', 'suffix', 'replace'].includes(op)
  )
    step.value = ['join', 'joinFields'].includes(op) ? ' ' : op === 'split' ? ',' : '';
  if (op === 'replace') step.search = '';
  if (op === 'lookup') step.entries = [];
  if (op === 'joinFields')
    step.fields = props.automaticInputs ? [] : (props.inputs?.map((input) => input.name) ?? []);
  if (op === 'javascript') {
    step.runtime = 'identitybox-js-v1';
    step.code = 'function transform(value, inputs) {\n  return value;\n}';
  }
  emit('update:modelValue', [...props.modelValue, step]);
  active.value = props.modelValue.length;
  choosing.value = false;
  query.value = '';
  await nextTick();
  document.getElementById(`${titleId}-step-${active.value}`)?.focus();
}
function remove(index: number) {
  emit(
    'update:modelValue',
    props.modelValue.filter((_, i) => i !== index),
  );
  active.value = Math.min(index, props.modelValue.length - 2);
}
function move(index: number, delta: number) {
  const steps = [...props.modelValue];
  const step = steps.splice(index, 1)[0]!;
  steps.splice(index + delta, 0, step);
  emit('update:modelValue', steps);
  active.value = index + delta;
}
function pathText(path: string[]) {
  return path.map((item) => item.replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
}
const availableInputs = computed(() => {
  const options = new Map<string, string>();
  for (const option of props.inputOptions ?? []) {
    const key = option.path.at(-1)!;
    if (!options.has(key)) options.set(key, option.label);
  }
  for (const input of props.inputs ?? [])
    options.set(input.name, input.name + ' (saved reference)');
  return [...options].map(([key, label]) => ({ key, label }));
});
function moveField(step: Transform, index: number, delta: number) {
  const fields = [...(step.fields ?? [])];
  const field = fields.splice(index, 1)[0]!;
  fields.splice(index + delta, 0, field);
  step.fields = fields;
}
function setPath(index: number, value: string) {
  const inputs = [...(props.inputs ?? [])];
  inputs[index] = {
    ...inputs[index]!,
    sourcePath: value.split('/').map((item) => item.replaceAll('~1', '/').replaceAll('~0', '~')),
  };
  emit('update:inputs', inputs);
}
function show(value: unknown) {
  const text = JSON.stringify(value, null, 2) ?? 'null';
  return text.length > 2000 ? text.slice(0, 2000) + '\n…' : text;
}
</script>

<template>
  <button
    v-if="compact"
    type="button"
    class="btn btn-outline-secondary w-100"
    :disabled="disabled"
    aria-haspopup="dialog"
    :title="
      modelValue.length
        ? modelValue.map((step) => label(step.op)).join(' → ')
        : 'Use the value as is, or add transformations'
    "
    @click="openEditor"
  >
    <span aria-hidden="true" class="me-1">ƒ</span> Transformations
    <span class="badge rounded-pill text-bg-secondary ms-1">{{ modelValue.length }}</span>
  </button>
  <div v-else class="border rounded bg-body-tertiary p-3 my-3">
    <div class="d-flex align-items-center justify-content-between gap-3 mb-3">
      <h3 class="fs-6 mb-2">Transformations</h3>
      <span class="badge rounded-pill text-bg-secondary ms-2">{{ modelValue.length }} / 10</span>
    </div>
    <p v-if="!modelValue.length" class="form-text">
      {{
        sourceFree
          ? 'Set a static value, or build a value using Join fields or JavaScript. No starting attribute is needed.'
          : 'Use the source value as is, or add steps to format and transform it.'
      }}
    </p>
    <ol v-else class="small text-body-secondary ps-4 my-3">
      <li v-for="(step, index) in modelValue" :key="index">{{ label(step.op) }}</li>
    </ol>
    <button
      type="button"
      class="btn btn-outline-secondary"
      :disabled="disabled"
      @click="openEditor"
    >
      {{ modelValue.length ? 'Configure transformations' : 'Add transformations' }} ↗
    </button>
  </div>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="transform-dialog p-0 border rounded-3 text-body bg-body"
      :aria-labelledby="titleId"
      @cancel="closeEditor"
    >
      <div class="d-flex align-items-start justify-content-between gap-3 border-bottom p-3 p-lg-4">
        <div>
          <div class="small text-uppercase fw-semibold text-body-secondary">
            MAPPING TRANSFORMATIONS
          </div>
          <h2 class="fs-5 mb-3" :id="titleId">Configure transformations</h2>
          <p>{{ context || 'Source value → Identity attribute' }}</p>
        </div>
        <AppButton aria-label="Close transformations" @click="closeEditor" label="✕" />
      </div>
      <div class="transform-body row g-0 flex-grow-1 overflow-auto">
        <div class="col-lg-3 bg-body-tertiary border-end p-3 overflow-auto">
          <div class="d-flex align-items-center justify-content-between gap-3 mb-3">
            <h3 class="fs-6 mb-2">Pipeline</h3>
            <span class="form-text">{{ modelValue.length }} / 10 steps</span>
          </div>
          <p class="form-text">Steps run from top to bottom.</p>
          <div class="small text-uppercase text-body-secondary my-3">
            {{
              sourceFree ? (inputOptions ? 'IDENTITY ATTRIBUTES' : 'NAMED INPUTS') : 'SOURCE VALUE'
            }}
          </div>
          <button
            v-for="(step, index) in modelValue"
            :key="index"
            type="button"
            class="btn btn-outline-secondary d-flex align-items-center gap-2 w-100 text-start my-2"
            :class="{ active: active === index && !choosing }"
            :aria-current="active === index && !choosing ? 'step' : undefined"
            @click="
              active = index;
              choosing = false;
            "
          >
            <span class="rounded bg-primary-subtle text-primary-emphasis px-2 py-1 small">{{
              index + 1
            }}</span
            ><strong>{{ label(step.op) }}</strong>
          </button>
          <p v-if="!modelValue.length" class="form-text">No transformations yet.</p>
          <AppButton
            :disabled="disabled || modelValue.length >= 10"
            @click="
              choosing = true;
              query = '';
            "
            class="w-100 mt-3"
            label="＋ Add transformation"
          />
          <div class="small text-uppercase text-body-secondary my-3">
            {{ outputLabel || 'IDENTITY ATTRIBUTE' }}
          </div>
        </div>
        <div class="col-lg-9 p-3 p-lg-4 overflow-auto">
          <details v-if="automaticInputs" class="border rounded p-3 mb-4">
            <summary>
              Available identity attributes
              <span class="badge rounded-pill text-bg-secondary ms-2">{{
                availableInputs.length
              }}</span>
            </summary>
            <p>
              All identity attributes are available automatically. In JavaScript, use
              <code>inputs.firstName</code>. Configured attributes take precedence over core fields
              with the same identifier.
            </p>
            <ul>
              <li v-for="input in availableInputs" :key="input.key">
                {{ input.label }} · <code>inputs.{{ input.key }}</code>
              </li>
            </ul>
          </details>
          <details v-else class="border rounded p-3 mb-4" :open="sourceFree || undefined">
            <summary>
              Named inputs
              <span class="badge rounded-pill text-bg-secondary ms-2">{{
                inputs?.length ?? 0
              }}</span>
            </summary>
            <p>
              Optional fields from this application account, available to Join fields and
              JavaScript.
            </p>
            <div
              v-for="(input, index) in inputs"
              :key="index"
              class="transform-input-row d-flex flex-column flex-md-row align-items-md-end gap-2 my-3"
            >
              <label class="form-label d-block flex-grow-1 mb-0"
                >Name<input
                  class="form-control"
                  v-model="input.name"
                  required
                  pattern="[A-Za-z][A-Za-z0-9_]{0,119}"
                  placeholder="firstName"
                  :disabled="disabled"
              /></label>
              <label class="form-label d-block flex-grow-1 mb-0"
                >Account field<AccountAttributeInput
                  class="form-control"
                  :model-value="pathText(input.sourcePath)"
                  :options="
                    (inputOptions ?? []).map((field) => ({
                      label: field.label,
                      value: pathText(field.path),
                    }))
                  "
                  required
                  placeholder="givenName"
                  :disabled="disabled"
                  @update:model-value="setPath(index, $event)"
              /></label>
              <AppButton
                :disabled="disabled"
                @click="
                  emit(
                    'update:inputs',
                    inputs!.filter((_, i) => i !== index),
                  )
                "
                :aria-label="'Remove input ' + input.name"
                label="✕"
              />
            </div>
            <AppButton
              :disabled="disabled || (inputs?.length ?? 0) >= 16"
              @click="emit('update:inputs', [...(inputs ?? []), { name: '', sourcePath: [''] }])"
              label="＋ Add input"
            />
          </details>
          <div
            v-if="!modelValue.length && !choosing"
            class="border rounded p-3 mb-3 bg-body-tertiary text-body-secondary small"
          >
            Source value passes through unchanged. Add a transformation to get started.
          </div>
          <template v-for="(step, index) in modelValue" :key="index">
            <div v-if="active === index && !choosing" class="pb-3">
              <div class="small text-uppercase fw-semibold text-body-secondary">
                STEP {{ index + 1 }} OF {{ modelValue.length }}
              </div>
              <h2
                class="fs-5 mb-3 focus-ring shadow-none"
                :id="`${titleId}-step-${index}`"
                tabindex="-1"
              >
                {{ label(step.op) }}
              </h2>
              <p>{{ operations.find((item) => item.op === step.op)?.description }}</p>
              <label class="form-label d-block my-3" v-if="step.op === 'replace'"
                >Find text<input
                  class="form-control"
                  v-model="step.search"
                  required
                  maxlength="1000"
                  :disabled="disabled"
              /></label>
              <label
                class="form-label d-block my-3"
                v-if="
                  [
                    'split',
                    'join',
                    'joinFields',
                    'static',
                    'default',
                    'prefix',
                    'suffix',
                    'replace',
                  ].includes(step.op)
                "
                >{{
                  ['split', 'join', 'joinFields'].includes(step.op)
                    ? 'Separator'
                    : step.op === 'replace'
                      ? 'Replace with'
                      : 'Text value'
                }}<input
                  class="form-control"
                  v-model="step.value"
                  :required="step.op === 'split'"
                  maxlength="1000"
                  :disabled="disabled"
              /></label>
              <template v-if="step.op === 'joinFields'">
                <template v-if="automaticInputs">
                  <p class="form-text">
                    Choose attributes in the order to join them. Empty values are skipped.
                  </p>
                  <div
                    v-for="(field, i) in step.fields"
                    :key="i"
                    class="transform-input-row d-flex flex-column flex-md-row align-items-md-end gap-2 my-3"
                  >
                    <label class="form-label d-block flex-grow-1 mb-0"
                      >Attribute {{ i + 1
                      }}<select
                        class="form-select"
                        v-model="step.fields![i]"
                        :disabled="disabled"
                        required
                      >
                        <option value="">Choose an attribute</option>
                        <option
                          v-if="field && !availableInputs.some((input) => input.key === field)"
                          :value="field"
                        >
                          {{ field }} (saved reference)
                        </option>
                        <option
                          v-for="input in availableInputs"
                          :key="input.key"
                          :value="input.key"
                        >
                          {{ input.label }}
                        </option>
                      </select></label
                    >
                    <AppButton
                      :disabled="disabled || i === 0"
                      @click="moveField(step, i, -1)"
                      label="Move up"
                    />
                    <AppButton
                      :disabled="disabled || i === step.fields!.length - 1"
                      @click="moveField(step, i, 1)"
                      label="Move down"
                    />
                    <AppButton
                      :disabled="disabled"
                      @click="step.fields!.splice(i, 1)"
                      label="Remove"
                    />
                  </div>
                  <AppButton
                    :disabled="disabled || (step.fields?.length ?? 0) >= 16"
                    @click="step.fields!.push('')"
                    label="＋ Add attribute to join"
                  />
                </template>
                <template v-else>
                  <label class="form-label d-block my-3"
                    >Input names, in order<input
                      class="form-control"
                      :value="step.fields?.join(', ')"
                      :disabled="disabled"
                      placeholder="firstName, lastName"
                      @input="
                        step.fields = ($event.target as HTMLInputElement).value
                          .split(',')
                          .map((name) => name.trim())
                          .filter(Boolean)
                      "
                  /></label>
                  <p class="form-text">
                    Configure these names under Named inputs. Empty fields are skipped.
                  </p>
                </template>
              </template>
              <template v-if="step.op === 'lookup'">
                <div
                  v-for="(entry, i) in step.entries"
                  :key="i"
                  class="transform-input-row d-flex flex-column flex-md-row align-items-md-end gap-2 my-3"
                >
                  <label class="form-label d-block flex-grow-1 mb-0"
                    >From<input
                      class="form-control"
                      v-model="entry.from"
                      maxlength="1000"
                      :disabled="disabled" /></label
                  ><label class="form-label d-block flex-grow-1 mb-0"
                    >To<input
                      class="form-control"
                      v-model="entry.to"
                      maxlength="1000"
                      :disabled="disabled" /></label
                  ><AppButton
                    :disabled="disabled"
                    @click="step.entries!.splice(i, 1)"
                    label="Remove"
                  />
                </div>
                <AppButton
                  :disabled="disabled || step.entries!.length >= 100"
                  @click="step.entries!.push({ from: '', to: '' })"
                  label="Add lookup value"
                />
              </template>
              <template v-if="step.op === 'javascript'">
                <div
                  class="d-flex flex-wrap justify-content-between gap-2 bg-body-tertiary rounded p-2 small"
                >
                  <code>transform(value, inputs)</code><span>JavaScript · 2 s limit</span>
                </div>
                <label class="form-label d-block my-3"
                  >Function<textarea
                    v-model="step.code"
                    class="code-editor form-control font-monospace"
                    rows="14"
                    spellcheck="false"
                    autocapitalize="off"
                    autocomplete="off"
                    aria-label="JavaScript transform function"
                    :disabled="disabled"
                    required
                  />
                </label>
                <p class="form-text">
                  Return a synchronous JSON value. Named fields are available as
                  <code>inputs.firstName</code>. No network, packages or secrets.
                </p>
                <details>
                  <summary>Example: combine names</summary>
                  <pre
                    class="transform-json bg-body-tertiary rounded p-3 small text-break overflow-auto"
                  >
function transform(value, inputs) {
  return [inputs.firstName, inputs.lastName]
    .filter(Boolean)
    .join(" ");
}</pre
                  >
                </details>
              </template>
              <p
                v-if="
                  [
                    'trim',
                    'lowercase',
                    'uppercase',
                    'unique',
                    'filterEmpty',
                    'number',
                    'boolean',
                    'text',
                  ].includes(step.op)
                "
                class="border rounded p-3 mb-3 bg-body-tertiary text-body-secondary small"
              >
                This step is ready to use. No additional settings are needed.
              </p>
              <div v-if="traces?.find((trace) => trace.step === index + 1)" class="row g-3 mt-3">
                <div class="col-md-6">
                  <span>INPUT</span>
                  <pre
                    class="transform-json bg-body-tertiary rounded p-3 small text-break overflow-auto"
                    >{{ show(traces.find((trace) => trace.step === index + 1)!.input) }}</pre
                  >
                </div>
                <div class="col-md-6">
                  <span>OUTPUT</span>
                  <pre
                    class="transform-json bg-body-tertiary rounded p-3 small text-break overflow-auto"
                    >{{ show(traces.find((trace) => trace.step === index + 1)!.output) }}</pre
                  >
                </div>
              </div>
              <div class="d-flex flex-wrap gap-2 mt-3">
                <AppButton
                  :disabled="disabled || index === 0"
                  @click="move(index, -1)"
                  label="Move up"
                /><AppButton
                  :disabled="disabled || index === modelValue.length - 1"
                  @click="move(index, 1)"
                  label="Move down"
                /><AppButton
                  :disabled="disabled"
                  @click="remove(index)"
                  variant="outline-danger"
                  label="Remove step"
                />
              </div>
            </div>
          </template>
          <div v-if="choosing" class="pb-3">
            <label class="form-label d-block my-3"
              >Find a transformation<input
                class="form-control"
                v-model="query"
                type="search"
                placeholder="Search text, lists, JavaScript…"
                :disabled="disabled"
            /></label>
            <div class="row g-3 my-3">
              <div v-for="item in filtered" :key="item.op" class="col-md-6">
                <button
                  class="btn btn-light border rounded d-flex align-items-start justify-content-between gap-3 w-100 h-100 p-3 text-start"
                  type="button"
                  :disabled="disabled"
                  @click="add(item.op)"
                >
                  <div>
                    <strong>{{ item.label }}</strong
                    ><small class="d-block text-body-secondary mt-1">{{ item.description }}</small>
                  </div>
                  <span>{{ item.group }}</span>
                </button>
              </div>
              <p v-if="!filtered.length">No matching transformations.</p>
            </div>
            <AppButton @click="choosing = false" label="Cancel" />
          </div>
        </div>
      </div>
      <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 border-top p-3">
        <p class="form-text">
          {{ saveHint || 'Changes are kept in your source draft. Use Save sources to save them.' }}
        </p>
        <AppButton @click="closeEditor" variant="primary" label="Done" />
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
/* Native dialog bounds and code formatting have no Bootstrap equivalents. */
.transform-dialog {
  width: min(1180px, calc(100vw - 2rem));
  height: min(850px, calc(100dvh - 2rem));
  max-width: none;
  max-height: none;
}
.transform-dialog[open] {
  display: flex;
  flex-direction: column;
}
.transform-dialog::backdrop {
  background: rgb(0 0 0 / 50%);
}
.transform-body {
  min-height: 0;
}
.code-editor {
  tab-size: 2;
}
.transform-json {
  white-space: pre-wrap;
  max-height: 12rem;
}
</style>
