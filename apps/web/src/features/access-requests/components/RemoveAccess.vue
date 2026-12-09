<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import IdentitySelector from '../../../shared/components/IdentitySelector.vue';
import { computed, ref, watch } from 'vue';
type Entry = {
  assignmentId: string;
  targetId: string;
  targetType: 'role' | 'authorization';
  name: string;
  source: string;
  removable: boolean;
  explanation: string;
};
const props = defineProps<{
  request: ApiRequest;
}>();
const emit = defineEmits<{ submitted: [] }>();
const draft = new URLSearchParams(location.hash.split('?')[1] ?? '');
const initialAssignments = new Set((draft.get('assignments') ?? '').split(','));
const identityName = ref('');
const identityId = ref(draft.get('identityId') ?? ''),
  items = ref<Entry[]>([]),
  inherited = ref<{ targetId: string; name: string; viaRole: string }[]>([]),
  selected = ref<string[]>([]),
  comment = ref(''),
  busy = ref(false),
  saving = ref(false),
  error = ref(''),
  notice = ref('');
const chosen = computed(() => items.value.filter((i) => selected.value.includes(i.assignmentId)));
let generation = 0;
async function load() {
  const version = ++generation;
  selected.value = [];
  items.value = [];
  inherited.value = [];
  error.value = '';
  notice.value = '';
  if (!identityId.value) return;
  busy.value = true;
  try {
    const data = await props.request<{ items: Entry[]; inherited: typeof inherited.value }>(
      `access-requests/removable/${identityId.value}`,
    );
    if (version === generation) {
      items.value = data.items;
      selected.value = data.items
        .filter((i) => i.removable && initialAssignments.has(i.assignmentId))
        .map((i) => i.assignmentId);
      initialAssignments.clear();
      inherited.value = data.inherited;
    }
  } catch (e) {
    if (version === generation)
      error.value = e instanceof Error ? e.message : 'Unable to load access';
  } finally {
    if (version === generation) busy.value = false;
  }
}
watch(identityId, load, { immediate: true });
async function submit() {
  if (busy.value || !chosen.value.length) return;
  saving.value = true;
  busy.value = true;
  error.value = '';
  notice.value = '';
  const grouped = new Map<
    string,
    { targetType: 'role' | 'authorization'; targetId: string; assignmentIds: string[] }
  >();
  for (const item of chosen.value) {
    const key = `${item.targetType}:${item.targetId}`;
    const target = grouped.get(key) ?? {
      targetType: item.targetType,
      targetId: item.targetId,
      assignmentIds: [],
    };
    target.assignmentIds.push(item.assignmentId);
    grouped.set(key, target);
  }
  try {
    await props.request(
      'access-requests',
      {
        action: 'remove',
        identityIds: [identityId.value],
        targets: [...grouped.values()],
        comment: comment.value,
      },
      'POST',
    );
    selected.value = [];
    comment.value = '';
    notice.value = 'Removal request submitted.';
    emit('submitted');
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to submit removal';
  } finally {
    saving.value = false;
    busy.value = false;
  }
}
</script>
<template>
  <section class="card p-3 p-md-4 mt-3">
    <h2 class="fs-5 mb-3">Remove access</h2>
    <p>
      Select the direct assignments to remove. Access granted by another role or policy will remain.
    </p>
    <IdentitySelector
      v-model="identityId"
      :request="request"
      label="Person"
      title="Choose an eligible recipient"
      options-path="access-requests/eligible-identities"
      detail-path="access-requests/eligible-identities"
      :disabled="busy"
      @select="identityName = $event?.displayName ?? ''"
    />
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <p v-if="busy" role="status">
      {{ saving ? 'Submitting removal request…' : 'Loading assignments…' }}
    </p>
    <fieldset class="border-0 p-0 mt-3" :disabled="busy">
      <legend class="fs-5" v-if="identityId">Direct assignments</legend>
      <label
        v-for="item in items"
        :key="item.assignmentId"
        class="d-flex align-items-start gap-3 border-bottom py-3 mb-0"
        ><input
          class="form-check-input flex-shrink-0"
          type="checkbox"
          v-model="selected"
          :value="item.assignmentId"
          :disabled="!item.removable"
        /><span
          ><strong>{{ item.name }}</strong> ·
          {{ item.targetType === 'role' ? 'Role' : 'Entitlement'
          }}<small class="d-block text-body-secondary mt-1"
            >{{ item.source }} · {{ item.explanation }}</small
          ></span
        ></label
      >
      <p v-if="identityId && !busy && !items.length">No direct assignments are available.</p>
      <details class="my-3" v-if="inherited.length">
        <summary>Access inherited from roles ({{ inherited.length }})</summary>
        <p v-for="(item, index) in inherited" :key="index">
          {{ item.name }} · Granted by {{ item.viaRole }}. Remove the originating assignment or
          change its policy.
        </p>
      </details>
      <template v-if="chosen.length"
        ><h3 class="fs-6 mt-4">Review removal</h3>
        <p>
          {{ chosen.length }} selected assignments for {{ identityName }}. Other grants remain
          unchanged.
        </p>
        <ul>
          <li v-for="item in chosen" :key="item.assignmentId">
            {{ item.name }} · {{ item.source }}
          </li>
        </ul>
        <FormField
          label="Reason"
          as="textarea"
          v-model="comment"
          rows="3"
          maxlength="2000" /><AppButton
          :disabled="busy || !chosen.length"
          @click="submit"
          class="mt-3"
          variant="primary"
          label="Request removal"
      /></template>
    </fieldset>
  </section>
</template>
