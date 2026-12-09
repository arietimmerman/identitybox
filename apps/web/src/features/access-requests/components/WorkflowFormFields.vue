<script setup lang="ts">
import type { FormAnswers, WorkflowForm } from '../workflow';
defineProps<{ form: WorkflowForm; disabled?: boolean }>();
const answers = defineModel<FormAnswers>({ required: true });
function update(key: string, value: string | number | boolean) {
  answers.value = { ...answers.value, [key]: value };
}
</script>
<template>
  <div class="d-grid gap-3">
    <p v-if="form.description" class="text-body-secondary">{{ form.description }}</p>
    <label v-for="field in form.fields" :key="field.key" class="form-label mb-0">
      <span class="d-block mb-1"
        >{{ field.label }} <span v-if="field.required" class="text-danger">*</span></span
      >
      <textarea
        v-if="field.type === 'textarea'"
        :value="String(answers[field.key] ?? '')"
        @input="update(field.key, ($event.target as HTMLInputElement).value)"
        class="form-control"
        rows="3"
        :required="field.required"
        :disabled="disabled"
        maxlength="4000"
      />
      <select
        v-else-if="field.type === 'select'"
        :value="String(answers[field.key] ?? '')"
        @input="update(field.key, ($event.target as HTMLInputElement).value)"
        class="form-select"
        :required="field.required"
        :disabled="disabled"
      >
        <option value="">Choose an option</option>
        <option v-for="option in field.options" :key="option">{{ option }}</option>
      </select>
      <select
        v-else-if="field.type === 'checkbox'"
        :value="String(answers[field.key] ?? '')"
        @change="
          update(
            field.key,
            ($event.target as HTMLSelectElement).value === ''
              ? ''
              : ($event.target as HTMLSelectElement).value === 'true',
          )
        "
        class="form-select"
        :required="field.required"
        :disabled="disabled"
      >
        <option value="">Choose yes or no</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
      <input
        v-else-if="field.type === 'number'"
        :value="String(answers[field.key] ?? '')"
        @input="
          update(
            field.key,
            ($event.target as HTMLInputElement).value === ''
              ? ''
              : Number(($event.target as HTMLInputElement).value),
          )
        "
        type="number"
        step="any"
        class="form-control"
        :required="field.required"
        :disabled="disabled"
      />
      <input
        v-else
        :value="String(answers[field.key] ?? '')"
        @input="update(field.key, ($event.target as HTMLInputElement).value)"
        :type="field.type"
        class="form-control"
        :required="field.required"
        :disabled="disabled"
        maxlength="500"
      />
      <small v-if="field.help" class="d-block text-body-secondary mt-1">{{ field.help }}</small>
    </label>
  </div>
</template>
