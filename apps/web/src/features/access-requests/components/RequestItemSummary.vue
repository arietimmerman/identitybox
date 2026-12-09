<script setup lang="ts">
import { renderWorkflowText } from '../../../../../api/src/contracts/workflow-variables';
import { formAnswerLabel } from '../workflow';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
defineProps<{
  requester?: {
    requesterName?: string;
    requesterIdentityId?: string;
    requesterEmail?: string | null;
  };
  item: {
    currentStep?: number;
    skippedSteps?: number[];
    workflowSteps?: import('../workflow').WorkflowStep[];
    formResponses?: import('../workflow').FormResponses;
    identityName?: string;
    identityEmail?: string | null;
    identityId?: string;
    targetName?: string;
    targetType?: string;
    targetId: string;
    action: string;
    status: string;
  };
}>();
</script>
<template>
  <div class="bg-body-tertiary rounded p-3 my-3">
    <dl class="request-context mb-0">
      <div>
        <dt class="small fw-normal text-body-secondary mb-1">Requested for</dt>
        <dd class="mb-0 text-break">
          <strong class="fs-5">{{
            item.identityName || item.identityId || 'Unknown identity'
          }}</strong>
          <small v-if="item.identityEmail" class="d-block text-body-secondary">{{
            item.identityEmail
          }}</small>
        </dd>
      </div>
      <div>
        <dt class="small fw-normal text-body-secondary mb-1">Requested access</dt>
        <dd class="mb-0 text-break">
          <strong class="fs-5">{{ item.targetName || item.targetId }}</strong>
          <small class="d-block text-body-secondary">{{
            item.targetType === 'role' ? 'Role' : 'Application entitlement'
          }}</small>
          <slot name="access-details" />
        </dd>
      </div>
      <div v-if="requester" class="request-context-requester border-top pt-2">
        <dt class="small fw-normal text-body-secondary mb-1">Requested by</dt>
        <dd class="mb-0 text-break">
          <strong>{{
            requester.requesterName || requester.requesterIdentityId || 'Unknown identity'
          }}</strong>
          <small v-if="requester.requesterEmail" class="d-block text-body-secondary">{{
            requester.requesterEmail
          }}</small>
        </dd>
      </div>
    </dl>
    <template v-for="(step, index) in item.workflowSteps" :key="index">
      <section
        v-if="
          step.type === 'approval' &&
          step.instructions &&
          index <= (item.currentStep ?? -1) &&
          !item.skippedSteps?.includes(index)
        "
        class="mt-3 border-top pt-3"
      >
        <h4 class="fs-6">Reviewer instructions · Step {{ index + 1 }}</h4>
        <p class="mb-0 text-break" style="white-space: pre-wrap">
          {{ renderWorkflowText(step.instructions, item.formResponses ?? {}) }}
        </p>
      </section>
    </template>
    <details
      v-if="item.formResponses && Object.keys(item.formResponses).length"
      class="mt-3 border-top pt-3"
    >
      <summary>Information supplied by the requester</summary>
      <template v-for="step in item.workflowSteps" :key="step.type === 'form' ? step.form.key : ''">
        <section v-if="step.type === 'form' && item.formResponses[step.form.key]" class="mt-3">
          <h4 class="fs-6">
            {{ renderWorkflowText(step.form.title, item.formResponses ?? {}, 200) }}
          </h4>
          <dl class="small">
            <template v-for="field in step.form.fields" :key="field.key"
              ><dt>{{ renderWorkflowText(field.label, item.formResponses ?? {}, 500) }}</dt>
              <dd class="text-break" style="white-space: pre-wrap">
                {{ formAnswerLabel(item.formResponses[step.form.key].answers[field.key]) }}
              </dd></template
            >
          </dl>
          <small class="text-body-secondary"
            >Submitted
            {{ new Date(item.formResponses[step.form.key].submittedAt).toLocaleString() }}</small
          >
        </section>
      </template>
    </details>
    <div class="d-flex flex-wrap align-items-center gap-3 mt-3 small">
      <span
        class="badge"
        :class="item.action === 'remove' ? 'text-bg-warning' : 'text-bg-primary'"
        >{{ item.action === 'remove' ? 'Remove access' : 'Grant access' }}</span
      >
      <span>Approval status <StatusBadge :status="item.status" /></span>
    </div>
  </div>
</template>

<style scoped>
.request-context {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
  gap: 1rem;
}
.request-context > div {
  min-width: 0;
  overflow-wrap: anywhere;
}
.request-context-requester {
  grid-column: 1 / -1;
}
</style>
