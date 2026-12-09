<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { usePagedQuery } from '../../../shared/composables/use-paged-query';
import type { ApiRequest } from '../../../shared/api/api-client';

import { computed, ref, useId, watch } from 'vue';
type Option = { id: string; name?: string };
const props = defineProps<{
  request: ApiRequest;
  resource: string;
  modelValue: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const id = useId();
const search = ref(''),
  selected = ref<Option>();
const options = computed(() =>
  selected.value && !items.value.some((item) => item.id === selected.value?.id)
    ? [selected.value, ...items.value]
    : items.value,
);
const query = usePagedQuery<Option>({
  limit: 50,
  errorMessage: 'Unable to search objects.',
  fetch: async (offset) => ({
    ...(await props.request<{ items: Option[]; total: number }>(
      `internal-access/objects/${props.resource}?search=${encodeURIComponent(search.value.trim())}&offset=${offset}`,
    )),
    offset,
    limit: 50,
  }),
});
const { items, total, offset, busy: loading, error } = query;
const load = (offset = 0) => query.load(offset);
function choose(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  selected.value = options.value.find((item) => item.id === value);
  emit('update:modelValue', value);
}
watch(
  () => props.resource,
  () => {
    search.value = '';
    selected.value = undefined;
    items.value = [];
    void load();
  },
  { immediate: true },
);
watch(
  () => props.modelValue,
  (value) => {
    if (!value) selected.value = undefined;
  },
);
</script>
<template>
  <fieldset :disabled="disabled" class="border rounded p-3">
    <legend class="float-none w-auto px-2 fs-6">Choose an object</legend>
    <label :for="`${id}-search`" class="form-label">Search {{ resource }}</label>
    <div class="d-flex gap-2 mb-3">
      <input
        :id="`${id}-search`"
        v-model="search"
        type="search"
        maxlength="200"
        class="form-control"
        @keydown.enter.prevent="load()"
      />
      <AppButton :disabled="loading" @click="load()" label="Search" />
    </div>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <label :for="`${id}-object`" class="form-label">Object</label>
    <select
      :id="`${id}-object`"
      class="form-select"
      :value="modelValue"
      required
      :disabled="loading || !!error"
      @change="choose"
    >
      <option value="" disabled>Select an object</option>
      <option v-for="option in options" :key="option.id" :value="option.id">
        {{ option.name || option.id }}
      </option>
    </select>
    <div class="small text-body-secondary mt-2" role="status">
      {{ loading ? 'Loading objects…' : `${total.toLocaleString()} matching objects` }}
    </div>
    <nav
      v-if="total > 50"
      class="d-flex flex-wrap align-items-center gap-2 mt-3"
      aria-label="Object results pages"
    >
      <AppButton
        :disabled="loading || offset === 0"
        @click="load(offset - 50)"
        class="btn-sm"
        label="Previous"
      />
      <span class="small">{{ offset + 1 }}–{{ Math.min(offset + 50, total) }} of {{ total }}</span>
      <AppButton
        :disabled="loading || offset + 50 >= total"
        @click="load(offset + 50)"
        class="btn-sm"
        label="Next"
      />
    </nav>
  </fieldset>
</template>
