<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { ref } from 'vue';
import PagedSelectionDialog from '../../../shared/components/PagedSelectionDialog.vue';
type Target = { id: string; name: string };
const props = defineProps<{
  modelValue: Target[];
  kind: 'role' | 'authorization';
  applicationId: string;
  disabled: boolean;
  request: ApiRequest;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: Target[]] }>();
const open = ref(false);
async function fetchTargets(search: string, offset: number) {
  const params = new URLSearchParams({ kind: props.kind, search, offset: String(offset) });
  if (props.applicationId) params.set('applicationId', props.applicationId);
  const page = await props.request<{ items: Target[]; hasMore: boolean }>(
    `certification-campaigns/targets?${params}`,
  );
  return {
    items: page.items,
    hasMore: page.hasMore,
    offset,
    limit: 50,
    total: offset + page.items.length + (page.hasMore ? 1 : 0),
  };
}
function toggle(item: Target) {
  if (props.disabled) return;
  const selected = props.modelValue.some((target) => target.id === item.id);
  if (!selected && props.modelValue.length >= 500) return;
  emit(
    'update:modelValue',
    selected
      ? props.modelValue.filter((target) => target.id !== item.id)
      : [...props.modelValue, item],
  );
}
</script>
<template>
  <div class="my-3">
    <AppButton
      :disabled="disabled || modelValue.length >= 500"
      @click="open = true"
      :label="kind === 'role' ? 'Select roles' : 'Select entitlements'"
    />
    <ul v-if="modelValue.length" class="list-group mt-2">
      <li
        v-for="item in modelValue"
        :key="item.id"
        class="list-group-item d-flex justify-content-between align-items-center gap-3"
      >
        {{ item.name }}
        <AppButton
          :disabled="disabled"
          :aria-label="`Remove ${item.name}`"
          @click="
            emit(
              'update:modelValue',
              modelValue.filter((target) => target.id !== item.id),
            )
          "
          class="btn-sm"
          label="Remove"
        />
      </li>
    </ul>
    <PagedSelectionDialog
      :open="open"
      :title="kind === 'role' ? 'Select roles' : 'Select entitlements'"
      :fetch="fetchTargets"
      :filters="[kind, applicationId]"
      :item-key="(item) => item.id"
      :item-label="(item) => item.name"
      :selected-keys="modelValue.map((item) => item.id)"
      multiple
      :max="500"
      :disabled="disabled"
      @toggle="toggle"
      @close="open = false"
    />
  </div>
</template>
