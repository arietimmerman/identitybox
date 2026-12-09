<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { useAsyncResource } from '../../../shared/composables/use-async-resource';
import FormField from '../../../shared/components/FormField.vue';
import { ref, watch } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import OwnerSelector from '../../../shared/components/OwnerSelector.vue';
import type { Item } from '../certification';

const props = defineProps<{ request: ApiRequest; campaignId: string; item: Item; busy: boolean }>();
const emit = defineEmits<{
  submit: [
    body: {
      reviewerIdentityId?: string;
      reviewerWorkgroupId?: string;
      comment: string;
      version: number;
    },
  ];
  cancel: [];
}>();
const identityId = ref(''),
  workgroupId = ref(''),
  comment = ref('');
const resource = useAsyncResource<{
  name: string;
  kind: string;
  canAssign: boolean;
  eligibleCount: number;
  message: string;
  reviewers: { id: string; name: string }[];
} | null>('Unable to check reviewer eligibility');
const { data: preview, busy: checking, error } = resource;
watch([identityId, workgroupId], async () => {
  resource.invalidate();
  preview.value = null;
  error.value = '';
  if (!identityId.value && !workgroupId.value) return;
  await resource.load(() =>
    props.request<NonNullable<typeof preview.value>>(
      `certification-campaigns/${props.campaignId}/items/${props.item.id}/reassignment-preview`,
      {
        reviewerIdentityId: identityId.value || undefined,
        reviewerWorkgroupId: workgroupId.value || undefined,
      },
      'POST',
    ),
  );
});
function submit() {
  if (props.busy || checking.value || !preview.value?.canAssign || !comment.value.trim()) return;
  emit('submit', {
    reviewerIdentityId: identityId.value || undefined,
    reviewerWorkgroupId: workgroupId.value || undefined,
    comment: comment.value.trim(),
    version: props.item.version,
  });
}
</script>
<template>
  <form class="border rounded p-3 mb-3" @submit.prevent="submit">
    <h4 class="fs-6">Reassign review</h4>
    <p class="small text-body-secondary">
      Current reviewer:
      <strong>{{ item.reviewer_workgroup_name || item.reviewer_name || 'Unassigned' }}</strong>
    </p>
    <OwnerSelector
      v-model:identity-id="identityId"
      v-model:workgroup-id="workgroupId"
      :request="request"
      :options-path="`certification-campaigns/${campaignId}/items/${item.id}/reviewer-options`"
      :detail-path="`certification-campaigns/${campaignId}/items/${item.id}/reviewer-options`"
      label="New reviewer"
      :disabled="busy"
    />
    <div class="mt-3" aria-live="polite">
      <p v-if="checking" class="small text-body-secondary">Checking eligible reviewers…</p>
      <p v-if="error" class="alert alert-danger">{{ error }}</p>
      <div
        v-if="preview"
        :class="preview.canAssign ? 'bg-body-tertiary rounded p-3' : 'alert alert-warning'"
      >
        <strong>{{ preview.name }}</strong>
        <span v-if="preview.kind === 'workgroup'" class="badge text-bg-secondary ms-2"
          >Workgroup</span
        >
        <p class="small mb-1 mt-1">{{ preview.message }}</p>
        <p v-if="preview.kind === 'workgroup' && preview.eligibleCount" class="small mb-0">
          {{ preview.eligibleCount }} eligible reviewers:
          {{ preview.reviewers.map((r) => r.name).join(', ')
          }}<span v-if="preview.eligibleCount > preview.reviewers.length">
            and {{ preview.eligibleCount - preview.reviewers.length }} more</span
          >.
        </p>
      </div>
    </div>
    <FormField
      label="Reason for reassignment"
      label-class="form-label d-block mt-3"
      as="textarea"
      v-model="comment"
      :disabled="busy"
      maxlength="2000"
      rows="2"
      required
    />
    <p class="small text-body-secondary">
      The new reviewer will be notified. The reason is retained in the audit history.
    </p>
    <div class="d-flex gap-2">
      <AppButton
        :disabled="busy || checking || !preview?.canAssign || !comment.trim()"
        type="submit"
        variant="primary"
        :label="busy ? 'Saving…' : 'Save reviewer'"
      />
      <AppButton :disabled="busy" @click="emit('cancel')" label="Cancel" />
    </div>
  </form>
</template>
