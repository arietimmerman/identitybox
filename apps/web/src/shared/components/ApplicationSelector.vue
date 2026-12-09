<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue';
import type { ApiRequest } from '../api/api-client';
import type { AccountSchema } from '../../../../api/src/contracts/account-schema';
import { usePagedQuery } from '../composables/use-paged-query';
import DirectoryPager from './DirectoryPager.vue';
type Application = { id: string; name: string; accountSchema?: AccountSchema };
const props = defineProps<{
  request: ApiRequest;
  modelValue?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
}>();
const emit = defineEmits<{
  'update:modelValue': [value: string | undefined];
  select: [application: Application];
}>();
const search = ref(''),
  selected = ref<Application>();
const query = usePagedQuery<Application>({
  limit: 25,
  errorMessage: 'Unable to load applications',
  fetch: (offset) =>
    props.request(
      `applications?${new URLSearchParams({ search: search.value, offset: String(offset), limit: '25' })}`,
    ),
});
const { items, total, offset, busy, error, load } = query;
const options = computed(() =>
  selected.value && !items.value.some((a) => a.id === selected.value?.id)
    ? [selected.value, ...items.value]
    : items.value,
);
function choose(event: Event) {
  const id = (event.target as HTMLSelectElement).value;
  const application = options.value.find((a) => a.id === id);
  selected.value = application;
  emit('update:modelValue', id || undefined);
  if (application) emit('select', application);
}
let generation = 0;
onScopeDispose(() => {
  ++generation;
});
watch(
  () => props.modelValue,
  async (id) => {
    const current = ++generation;
    selected.value = undefined;
    if (!id) return;
    try {
      const application =
        items.value.find((a) => a.id === id) ??
        (await props.request<Application>(`applications/${encodeURIComponent(id)}`));
      if (current !== generation) return;
      selected.value = application;
      emit('select', application);
    } catch (failure) {
      if (current === generation)
        error.value = failure instanceof Error ? failure.message : 'Unable to load application';
    }
  },
  { immediate: true },
);
watch(search, () => query.schedule());
onMounted(() => void load(0));
</script>
<template>
  <div>
    <input
      v-model="search"
      type="search"
      class="form-control mb-2"
      aria-label="Search applications"
      placeholder="Search applications"
    />
    <select
      aria-label="Application"
      class="form-select"
      :value="modelValue ?? ''"
      :required="!allowEmpty"
      @change="choose"
    >
      <option value="" :disabled="!allowEmpty">{{ emptyLabel ?? 'Select application' }}</option>
      <option v-for="application in options" :key="application.id" :value="application.id">
        {{ application.name }}
      </option>
    </select>
    <p v-if="error" class="text-danger" role="alert">{{ error }}</p>
    <DirectoryPager
      :offset="offset"
      :total="total"
      :limit="25"
      :disabled="busy"
      :count="items.length"
      @page="load"
    />
  </div>
</template>
