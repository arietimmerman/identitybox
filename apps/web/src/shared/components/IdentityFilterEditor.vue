<script setup lang="ts">
import AppButton from './AppButton.vue';
import type { ApiRequest } from '../api/api-client';

import { computed, onMounted, ref, watch } from 'vue';
import QueryFilter from './QueryFilter.vue';
import { empty, type Catalog, type Filter } from '../query-model';
const props = defineProps<{
  modelValue: Filter;
  request: ApiRequest;
  preview?: boolean;
  catalog?: Catalog;
}>();
const emit = defineEmits<{ 'update:modelValue': [Filter] }>();
const loadedCatalog = ref<Catalog>({}),
  error = ref(''),
  loading = ref(false);
const sample = ref<{
  items: { id: string; displayName: string; email: string | null }[];
  total: number;
} | null>(null);
const catalog = computed(() => (props.catalog?.identities ? props.catalog : loadedCatalog.value));
const checking = ref(false);
let sequence = 0;
watch(
  () => props.modelValue,
  () => {
    sample.value = null;
    sequence++;
    checking.value = false;
  },
  { deep: true },
);
async function load() {
  error.value = '';
  loading.value = true;
  try {
    loadedCatalog.value = await props.request<Catalog>('reporting/catalog');
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to load identity fields';
  } finally {
    loading.value = false;
  }
}
async function check() {
  const current = ++sequence;
  checking.value = true;
  error.value = '';
  try {
    const params = new URLSearchParams({
      filter: JSON.stringify(props.modelValue),
      status: 'active',
      limit: '5',
    });
    const result = await props.request<NonNullable<typeof sample.value>>(`identities?${params}`);
    if (current === sequence) sample.value = result;
  } catch (e) {
    if (current === sequence)
      error.value = e instanceof Error ? e.message : 'Unable to preview matches';
  } finally {
    if (current === sequence) checking.value = false;
  }
}
onMounted(() => {
  if (!props.catalog?.identities) void load();
});
</script>
<template>
  <div>
    <p v-if="loading" role="status">Loading identity fields…</p>
    <p v-if="error" class="alert alert-danger" role="alert">
      {{ error }}
      <AppButton @click="load" class="btn-sm" label="Reload fields" />
    </p>
    <template v-if="catalog.identities">
      <AppButton
        v-if="!('children' in modelValue)"
        @click="emit('update:modelValue', { kind: 'all', children: [modelValue] })"
        class="btn-sm mb-2"
        label="Add more conditions"
      />
      <QueryFilter
        :model-value="modelValue"
        :catalog="catalog"
        :request="request"
        dataset="identities"
        @update:model-value="emit('update:modelValue', $event)"
      />
      <AppButton
        @click="emit('update:modelValue', empty())"
        class="btn-sm px-0"
        variant="link"
        label="Clear conditions"
      />
      <template v-if="preview">
        <p class="small text-body-secondary">
          Only active identities receive automatic assignments. With no conditions, all active
          identities match.
        </p>
        <AppButton
          :disabled="checking"
          @click="check"
          :label="checking ? 'Checking…' : 'Preview matching identities'"
        />
        <div v-if="sample" class="mt-3" role="status">
          <strong>{{ sample.total.toLocaleString() }} matching identities</strong>
          <ul v-if="sample.items.length" class="mb-0">
            <li v-for="item in sample.items" :key="item.id">
              {{ item.displayName }} <span class="text-body-secondary">{{ item.email }}</span>
            </li>
          </ul>
          <small v-if="sample.total > sample.items.length"
            >Showing the first {{ sample.items.length }} matches.</small
          >
        </div>
      </template>
    </template>
  </div>
</template>
