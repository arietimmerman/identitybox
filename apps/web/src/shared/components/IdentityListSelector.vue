<script setup lang="ts">
import AppButton from './AppButton.vue';
import type { ApiRequest } from '../api/api-client';

import { ref } from 'vue';
import IdentitySelector from './IdentitySelector.vue';
type Identity = { id: string; displayName: string; email?: string | null };
const props = withDefaults(
  defineProps<{
    modelValue: Identity[];
    request: ApiRequest;
    label?: string;
    title?: string;
    disabled?: boolean;
    optionsPath?: string;
    detailPath?: string;
    max?: number;
  }>(),
  { label: 'Add an identity', title: 'Choose an identity' },
);
const emit = defineEmits<{ 'update:modelValue': [value: Identity[]] }>();
const pending = ref('');
function add(identity: Identity | null) {
  if (
    !identity ||
    props.disabled ||
    (props.max !== undefined && props.modelValue.length >= props.max) ||
    props.modelValue.some((item) => item.id === identity.id)
  )
    return;
  emit('update:modelValue', [
    ...props.modelValue,
    { id: identity.id, displayName: identity.displayName, email: identity.email },
  ]);
}
</script>
<template>
  <IdentitySelector
    v-model="pending"
    :request="request"
    :label="label"
    :title="title"
    :options-path="optionsPath"
    :detail-path="detailPath"
    clear-on-select
    :disabled="disabled || (max !== undefined && modelValue.length >= max)"
    @select="add"
  />
  <p v-if="max !== undefined" class="small text-body-secondary mt-2" role="status">
    {{ modelValue.length }} of {{ max }} identities selected
  </p>
  <ul v-if="modelValue.length" class="list-group list-group-flush mt-3" :aria-label="label">
    <li
      v-for="identity in modelValue"
      :key="identity.id"
      class="list-group-item d-flex align-items-center justify-content-between gap-3 px-0"
    >
      <div class="text-break">
        <strong>{{ identity.displayName }}</strong>
        <div class="small text-body-secondary">{{ identity.email || 'No email address' }}</div>
      </div>
      <AppButton
        :aria-label="`Remove ${identity.displayName}`"
        :disabled="disabled"
        @click="
          emit(
            'update:modelValue',
            modelValue.filter((item) => item.id !== identity.id),
          )
        "
        class="btn-sm flex-shrink-0"
        variant="outline-danger"
        label="Remove"
      />
    </li>
  </ul>
  <p v-else class="text-body-secondary mt-3 mb-0">No identities selected.</p>
</template>
