<script setup lang="ts">
import AppButton from './AppButton.vue';
import type { ApiRequest } from '../api/api-client';

import { computed, watch } from 'vue';
import ObjectTags from './ObjectTags.vue';
const props = defineProps<{
  modelValue: string[];
  active?: boolean;
  ids: string[];
  resource: string;
  disabled?: boolean;
  request: ApiRequest;
}>();
const emit = defineEmits<{
  'update:modelValue': [ids: string[]];
  'update:active': [active: boolean];
}>();
function toggle() {
  emit('update:modelValue', []);
  emit('update:active', !props.active);
}
const all = computed(
  () => props.ids.length > 0 && props.ids.every((id) => props.modelValue.includes(id)),
);
watch(
  () => props.ids.join(','),
  () => emit('update:modelValue', []),
);
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) emit('update:modelValue', []);
  },
);
</script>
<template>
  <div class="d-flex flex-wrap align-items-center gap-3 px-3" :class="{ 'border-bottom': active }">
    <AppButton
      :aria-expanded="!!active"
      :disabled="disabled || (!active && !ids.length)"
      @click="toggle"
      class="btn-sm text-body-secondary px-0"
      variant="link"
      :label="active ? 'Done tagging' : 'Tag objects'"
    />
    <template v-if="active">
      <label class="d-flex align-items-center gap-2 mb-0"
        ><input
          type="checkbox"
          class="form-check-input m-0"
          :checked="all"
          :indeterminate="modelValue.length > 0 && !all"
          :disabled="disabled || !ids.length || ids.length > 100"
          @change="emit('update:modelValue', all ? [] : [...ids])"
        />
        Select this page</label
      >
      <ObjectTags :request="request" :resource="resource" :object-ids="modelValue" />
      <AppButton
        v-if="modelValue.length"
        @click="emit('update:modelValue', [])"
        class="btn-sm"
        type="submit"
        variant="link"
        label="Clear selection"
      />
      <small class="text-body-secondary">Selection applies to this page only.</small>
    </template>
  </div>
</template>
