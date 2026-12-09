<script setup lang="ts">
import type { ApiRequest } from '../api/api-client';

import IdentitySelector from './IdentitySelector.vue';
import type { PrincipalOption as Principal } from '../../../../api/src/contracts/directory-options';
const props = defineProps<{
  identityId: string;
  workgroupId: string;
  request: ApiRequest;
  label: string;
  disabled?: boolean;
  optionsPath?: string;
  detailPath?: string;
  category?: string;
}>();
const emit = defineEmits<{
  select: [value: Principal | null];
  'update:identityId': [value: string];
  'update:workgroupId': [value: string];
}>();
function select(principal: Principal | null) {
  emit('select', principal);
  if (principal?.kind === 'workgroup') {
    emit('update:workgroupId', principal.id);
    emit('update:identityId', '');
  } else {
    emit('update:identityId', principal?.id ?? '');
    emit('update:workgroupId', '');
  }
}
</script>
<template>
  <IdentitySelector
    :model-value="workgroupId || identityId"
    :model-kind="workgroupId ? 'workgroup' : 'identity'"
    :include-workgroups="true"
    :request="request"
    :category="category"
    :options-path="optionsPath"
    :detail-path="detailPath"
    :label="label"
    :title="`Choose ${label.toLowerCase()}`"
    :disabled="disabled"
    @select="select"
  />
</template>
