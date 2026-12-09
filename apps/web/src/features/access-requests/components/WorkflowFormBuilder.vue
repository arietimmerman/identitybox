<script setup lang="ts">
import WorkflowTextEditor from './WorkflowTextEditor.vue';
import type { WorkflowVariable } from '../../../../../api/src/contracts/workflow-variables';
import type { FormResponses } from '../workflow';
import { ref } from 'vue';
import type { WorkflowForm, FormField } from '../workflow';
import WorkflowFormPreview from './WorkflowFormPreview.vue';
defineProps<{ variables?: WorkflowVariable[]; responses?: FormResponses }>();
const form = defineModel<WorkflowForm>({ required: true });
const preview = ref(false);
const types: { type: FormField['type']; label: string }[] = [
  { type: 'text', label: 'Short answer' },
  { type: 'textarea', label: 'Long answer' },
  { type: 'select', label: 'Choice' },
  { type: 'checkbox', label: 'Yes / No' },
  { type: 'number', label: 'Number' },
  { type: 'date', label: 'Date' },
];
function add(type: FormField['type']) {
  let n = form.value.fields.length + 1;
  while (form.value.fields.some((f) => f.key === `field_${n}`)) n++;
  form.value.fields.push({
    key: `field_${n}`,
    label: 'New question',
    type,
    required: true,
    ...(type === 'select' ? { options: ['Option 1', 'Option 2'] } : {}),
  });
}
function move(index: number, direction: number) {
  const field = form.value.fields.splice(index, 1)[0];
  form.value.fields.splice(index + direction, 0, field);
}
</script>
<template>
  <section>
    <div class="d-flex justify-content-between align-items-center mb-3">
      <h4 class="fs-6 mb-0">Request information</h4>
      <button type="button" class="btn btn-outline-primary btn-sm" @click="preview = true">
        Preview form
      </button>
    </div>
    <p class="small text-body-secondary">
      The requester completes this form before the workflow continues.
    </p>
    <div class="d-grid gap-3 mb-3">
      <WorkflowTextEditor
        v-model="form.title"
        label="Form title"
        :maxlength="120"
        :variables="variables"
      />
      <WorkflowTextEditor
        v-model="form.description"
        label="Instructions"
        multiline
        :variables="variables"
      />
    </div>
    <details class="mb-3">
      <summary class="small">Form variable name</summary>
      <label class="form-label w-100"
        >Stable key for conditions and API<input
          v-model="form.key"
          class="form-control"
          pattern="[A-Za-z][A-Za-z0-9_]*"
      /></label>
    </details>
    <article
      v-for="(field, index) in form.fields"
      :key="index"
      class="border rounded p-3 mb-3 bg-body"
    >
      <div class="d-flex gap-2 align-items-center mb-3">
        <strong class="me-auto">Question {{ index + 1 }}</strong
        ><button
          type="button"
          class="btn btn-sm btn-light"
          :disabled="index === 0"
          aria-label="Move question up"
          @click="move(index, -1)"
        >
          ↑</button
        ><button
          type="button"
          class="btn btn-sm btn-light"
          :disabled="index === form.fields.length - 1"
          aria-label="Move question down"
          @click="move(index, 1)"
        >
          ↓</button
        ><button
          type="button"
          class="btn btn-sm btn-outline-danger"
          @click="form.fields.splice(index, 1)"
        >
          Remove
        </button>
      </div>
      <WorkflowTextEditor
        v-model="field.label"
        label="Question"
        :maxlength="120"
        :variables="variables"
        class="mb-3"
      />
      <label class="form-label w-100"
        >Answer type<select
          v-model="field.type"
          class="form-select"
          @change="field.type === 'select' && (field.options ||= ['Option 1'])"
        >
          <option v-for="entry in types" :key="entry.type" :value="entry.type">
            {{ entry.label }}
          </option>
        </select></label
      >
      <label v-if="field.type === 'select'" class="form-label w-100"
        >Choices · one per line<textarea
          :value="field.options?.join('\n')"
          class="form-control"
          @input="field.options = ($event.target as HTMLTextAreaElement).value.split('\n')"
        />
      </label>
      <WorkflowTextEditor
        v-model="field.help"
        label="Helpful hint"
        :maxlength="500"
        :variables="variables"
        class="mb-3"
      />
      <label class="d-flex gap-2"
        ><input v-model="field.required" type="checkbox" class="form-check-input" />Required
        answer</label
      >
      <details class="mt-2">
        <summary class="small">Variable name</summary>
        <label class="form-label w-100"
          >Key<input v-model="field.key" class="form-control"
        /></label>
        <small class="d-block text-body-secondary mt-2"
          >Use in later steps: <code>{{ `forms.${form.key}.${field.key}` }}</code></small
        >
      </details>
    </article>
    <div class="d-flex flex-wrap gap-2">
      <button
        v-for="entry in types"
        :key="entry.type"
        type="button"
        class="btn btn-sm btn-outline-primary"
        :disabled="form.fields.length >= 30"
        @click="add(entry.type)"
      >
        ＋ {{ entry.label }}
      </button>
    </div>
    <WorkflowFormPreview
      :form="form"
      :responses="responses"
      :open="preview"
      @close="preview = false"
    />
  </section>
</template>
