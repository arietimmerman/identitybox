<script setup lang="ts">
import { resolvedWorkflowForm } from '../../../../../api/src/contracts/workflow-variables';
import { computed, ref } from 'vue';
import type { Item } from '../request';
import type { FormAnswers } from '../workflow';
import type { ApiRequest } from '../../../shared/api/api-client';
import WorkflowFormFields from './WorkflowFormFields.vue';
const props = defineProps<{ item: Item; request: ApiRequest }>();
const emit = defineEmits<{ submitted: [] }>();
const step = computed(() => props.item.workflowSteps?.[props.item.currentStep ?? -1]);
const resolvedForm = computed(() =>
  step.value?.type === 'form'
    ? resolvedWorkflowForm(step.value.form, props.item.formResponses ?? {})
    : null,
);
const answers = ref<FormAnswers>({}),
  busy = ref(false),
  error = ref('');
async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await props.request(
      `access-requests/items/${props.item.id}/form`,
      { stepIndex: props.item.currentStep, answers: answers.value },
      'POST',
    );
    answers.value = {};
    emit('submitted');
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to submit form';
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <form
    v-if="item.status === 'pending' && resolvedForm"
    :key="item.currentStep"
    :data-request-item-id="item.id"
    class="border border-primary rounded p-4 my-3"
    @submit.prevent="submit"
  >
    <span class="badge text-bg-primary mb-2">Your response is needed</span>
    <h3 class="fs-5">{{ resolvedForm.title }}</h3>
    <WorkflowFormFields :form="resolvedForm" v-model="answers" :disabled="busy" />
    <p v-if="error" class="alert alert-danger mt-3" role="alert">{{ error }}</p>
    <button type="submit" class="btn btn-primary mt-3" :disabled="busy">
      {{ busy ? 'Submitting…' : 'Submit and continue' }}
    </button>
  </form>
</template>
