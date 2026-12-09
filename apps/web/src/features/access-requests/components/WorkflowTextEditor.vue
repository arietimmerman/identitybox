<script setup lang="ts">
import { nextTick, ref } from 'vue';
import type { WorkflowVariable } from '../../../../../api/src/contracts/workflow-variables';
const props = withDefaults(
  defineProps<{
    label: string;
    variables?: WorkflowVariable[];
    multiline?: boolean;
    maxlength?: number;
    placeholder?: string;
  }>(),
  { variables: () => [], maxlength: 2000 },
);
const model = defineModel<string>({ default: '' });
const input = ref<HTMLInputElement | HTMLTextAreaElement>();
const error = ref('');
async function insert(event: Event) {
  const select = event.target as HTMLSelectElement;
  const path = select.value;
  select.value = '';
  if (!path) return;
  const token = `{{${path}}}`;
  const start = input.value?.selectionStart ?? model.value.length;
  const end = input.value?.selectionEnd ?? start;
  const value = model.value.slice(0, start) + token + model.value.slice(end);
  if (value.length > props.maxlength) {
    error.value = 'Shorten the text before inserting this answer.';
    return;
  }
  error.value = '';
  model.value = value;
  await nextTick();
  input.value?.focus();
  input.value?.setSelectionRange(start + token.length, start + token.length);
}
</script>
<template>
  <div class="workflow-text-editor">
    <label class="form-label d-block mb-0"
      >{{ label }}
      <textarea
        v-if="multiline"
        ref="input"
        v-model="model"
        class="form-control mt-2"
        rows="3"
        :maxlength="maxlength"
        :placeholder="placeholder"
      />
      <input
        v-else
        ref="input"
        v-model="model"
        class="form-control mt-2"
        :maxlength="maxlength"
        :placeholder="placeholder"
      />
    </label>
    <label
      v-if="variables.length"
      class="d-flex flex-wrap gap-2 align-items-center mt-2 small text-body-secondary"
    >
      Insert form answer
      <select
        class="form-select form-select-sm variable-picker"
        :aria-label="`Insert form answer into ${label}`"
        value=""
        @change="insert"
      >
        <option value="">Choose an earlier answer…</option>
        <option v-for="variable in variables" :key="variable.path" :value="variable.path">
          {{ variable.label }} ({{ variable.type }})
        </option>
      </select>
    </label>
    <p v-if="error" class="text-danger small mt-1" role="alert">{{ error }}</p>
  </div>
</template>
<style scoped>
.workflow-text-editor {
  min-width: 0;
}
.variable-picker {
  min-width: 0;
  width: 100%;
  max-width: 100%;
  flex: 1 1 220px;
}
</style>
