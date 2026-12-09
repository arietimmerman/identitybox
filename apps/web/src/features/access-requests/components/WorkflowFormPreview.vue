<script setup lang="ts">
import { resolvedWorkflowForm } from '../../../../../api/src/contracts/workflow-variables';
import { computed, ref, watch } from 'vue';
import AppDialog from '../../../shared/components/AppDialog.vue';
import WorkflowFormFields from './WorkflowFormFields.vue';
import type { FormAnswers, WorkflowForm, FormResponses } from '../workflow';
const props = defineProps<{ open: boolean; form: WorkflowForm; responses?: FormResponses }>();
defineEmits<{ close: [] }>();
const resolvedForm = computed(() => resolvedWorkflowForm(props.form, props.responses ?? {}));
const answers = ref<FormAnswers>({});
const submitted = ref(false);
watch(
  () => props.open,
  (open) => {
    if (open) {
      answers.value = {};
      submitted.value = false;
    }
  },
);
</script>
<template>
  <AppDialog :open="open" title="Form preview" size="fullscreen" @close="$emit('close')">
    <div class="requester-preview mx-auto py-3 py-md-5">
      <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
        <div>
          <h2 class="fs-4 mb-2">Information needed from you</h2>
          <p class="text-body-secondary mb-0">Complete this form to move your request forward.</p>
        </div>
        <button type="button" class="btn btn-outline-secondary" @click="$emit('close')">
          ← Back to editor
        </button>
      </div>
      <p class="small text-body-secondary">Preview only · answers are not saved</p>
      <form
        class="border border-primary rounded p-4 my-3 bg-body"
        @submit.prevent.stop="submitted = true"
      >
        <span class="badge text-bg-primary mb-2">Your response is needed</span>
        <h3 class="fs-5">{{ resolvedForm.title }}</h3>
        <WorkflowFormFields :form="resolvedForm" v-model="answers" />
        <p v-if="submitted" class="alert alert-success mt-3" role="status">
          Preview complete. In a real request, submitting this form continues the workflow. Nothing
          was saved.
        </p>
        <button type="submit" class="btn btn-primary mt-3">Submit and continue</button>
      </form>
    </div>
  </AppDialog>
</template>
<style scoped>
.requester-preview {
  max-width: 760px;
}
</style>
