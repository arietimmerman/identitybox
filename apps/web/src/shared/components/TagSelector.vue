<script setup lang="ts">
import AppButton from './AppButton.vue';
import type { ApiRequest } from '../api/api-client';

import { ref, watch } from 'vue';
const props = defineProps<{
  modelValue: string;
  resource: string;
  request: ApiRequest;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  'update:modelValue': [id: string];
  selected: [tag: { id: string; name: string }];
}>();
const search = ref(''),
  offset = ref(0),
  total = ref(0),
  loading = ref(false),
  error = ref('');
const items = ref<{ id: string; name: string }[]>([]),
  selected = ref<{ id: string; name: string }>();
let generation = 0;
async function load(page = 0) {
  const current = ++generation;
  offset.value = page;
  loading.value = true;
  error.value = '';
  try {
    const data = await props.request<{ items: { id: string; name: string }[]; total: number }>(
      `internal-access/tag-options?resource=${props.resource}&search=${encodeURIComponent(search.value)}&offset=${page}`,
    );
    if (current !== generation) return;
    items.value = data.items;
    total.value = data.total;
  } catch (e) {
    if (current === generation) error.value = String(e);
  } finally {
    if (current === generation) loading.value = false;
  }
}
function choose(tag: { id: string; name: string }) {
  selected.value = tag;
  emit('update:modelValue', tag.id);
  emit('selected', tag);
}
watch(
  () => props.modelValue,
  (id) => {
    if (!id) selected.value = undefined;
  },
);
watch(
  () => props.resource,
  () => {
    void load();
  },
  { immediate: true },
);
</script>
<template>
  <fieldset class="border rounded p-3" :disabled="disabled">
    <legend class="float-none w-auto fs-6 px-1">Permission tag</legend>
    <p v-if="selected" class="small">
      Selected: <strong>{{ selected.name }}</strong>
    </p>
    <div class="d-flex gap-2 mb-2">
      <input
        v-model="search"
        class="form-control"
        type="search"
        maxlength="200"
        aria-label="Find permission tag"
        placeholder="Search existing tags"
        @keydown.enter.prevent="load()"
      /><AppButton :disabled="loading" @click="load()" label="Search" />
    </div>
    <p v-if="loading" role="status">Loading tags…</p>
    <div v-else class="d-flex flex-wrap gap-2">
      <AppButton
        v-for="tag in items"
        :key="tag.id"
        :class="{ active: modelValue === tag.id }"
        :aria-pressed="modelValue === tag.id"
        @click="choose(tag)"
        class="btn-sm"
        :label="tag.name"
      />
      <p v-if="!items.length">No matching tags. Create a tag in the Tags tab.</p>
    </div>
    <div class="d-flex align-items-center gap-2 mt-2">
      <AppButton
        :disabled="loading || offset === 0"
        @click="load(offset - 50)"
        class="btn-sm"
        label="Previous"
      /><small>{{ total }} matching tags</small
      ><AppButton
        :disabled="loading || offset + 50 >= total"
        @click="load(offset + 50)"
        class="btn-sm"
        label="Next"
      />
    </div>
    <p v-if="error" role="alert" class="text-danger">{{ error }}</p>
  </fieldset>
</template>
