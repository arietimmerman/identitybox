<script setup lang="ts">
import AppButton from './AppButton.vue';
import type { ApiRequest } from '../api/api-client';

import { computed, ref, watch } from 'vue';
import AppDialog from './AppDialog.vue';
const props = defineProps<{
  request: ApiRequest;
  resource: string;
  objectIds: string[];
  detail?: boolean;
}>();
type Tag = {
  id: string;
  name: string;
  usage?: number;
  assigned?: boolean;
  permission_count?: number;
  permissions?: { name: string; resource: string }[];
};
const open = ref(false),
  busy = ref(false),
  loading = ref(false),
  error = ref(''),
  notice = ref('');
const search = ref(''),
  offset = ref(0),
  total = ref(0),
  items = ref<Tag[]>([]),
  assigned = ref<Tag[]>([]);
const truncated = ref(false),
  chosen = ref<Tag>(),
  operation = ref('add');
const targetKey = computed(() => `${props.resource}:${props.objectIds.join(',')}`);
let generation = 0;
async function load() {
  const current = ++generation;
  loading.value = true;
  error.value = '';
  try {
    const query = new URLSearchParams({
      resource: props.resource,
      search: search.value,
      offset: String(offset.value),
    });
    if (props.detail && props.objectIds.length === 1) query.set('objectId', props.objectIds[0]);
    const data = await props.request<{
      items: Tag[];
      total: number;
      assigned: Tag[];
      assignedTruncated: boolean;
    }>(`internal-access/tag-options?${query}`);
    if (current !== generation) return;
    items.value = data.items;
    total.value = data.total;
    assigned.value = data.assigned;
    truncated.value = data.assignedTruncated;
  } catch (e) {
    if (current === generation) error.value = String(e);
  } finally {
    if (current === generation) loading.value = false;
  }
}
watch(
  targetKey,
  () => {
    open.value = false;
    chosen.value = undefined;
    notice.value = '';
    assigned.value = [];
    search.value = '';
    offset.value = 0;
  },
  { immediate: true },
);
async function show() {
  chosen.value = undefined;
  search.value = '';
  offset.value = 0;
  operation.value = 'add';
  notice.value = '';
  open.value = true;
  await load();
}
async function page(next = 0) {
  offset.value = next;
  await load();
}
async function save() {
  if (!chosen.value || busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const result = await props.request<{ changed: number }>(`internal-access/bulk-tags`, {
      resource: props.resource,
      objectIds: props.objectIds,
      tagId: chosen.value.id,
      operation: operation.value,
    });
    notice.value = `${chosen.value.name}: ${operation.value === 'add' ? 'added to' : 'removed from'} ${result.changed} of ${props.objectIds.length} selected ${props.resource}.`;
    open.value = false;
    await load();
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="d-flex flex-wrap align-items-center gap-2 my-3">
    <button
      class="btn btn-sm"
      :class="detail ? 'btn-link text-body-secondary px-0' : 'btn-outline-secondary'"
      :disabled="!objectIds.length || objectIds.length > 100 || busy"
      @click="show"
    >
      {{ detail ? 'Tags' : `Manage tags (${objectIds.length} selected)` }}
    </button>
    <p v-if="notice" class="small mb-0" role="status">{{ notice }}</p>
    <p v-if="error && !open" class="text-danger mb-0" role="alert">
      {{ error }} <AppButton @click="load" class="btn-sm" type="submit" label="Retry tags" />
    </p>
  </div>
  <AppDialog v-if="open" :open="open" title="Manage tags" :busy="busy" @close="open = false">
    <div v-if="detail" class="d-flex flex-wrap align-items-center gap-2 mb-3">
      <strong class="small">Current tags</strong>
      <span v-for="tag in assigned" :key="tag.id" class="badge rounded-pill text-bg-secondary">{{
        tag.name
      }}</span>
      <span v-if="loading" class="small" role="status">Loading tags…</span>
      <span v-else-if="!assigned.length && !error" class="small text-body-secondary">No tags</span>
      <span v-if="truncated" class="small"
        >Showing first 100 tags. Search in Manage tags for more.</span
      >
    </div>
    <p>
      Apply one change to {{ objectIds.length }} selected {{ resource }}. Other tags are preserved.
    </p>
    <label class="form-label d-block"
      >Action<select v-model="operation" class="form-select" :disabled="busy">
        <option value="add">Add tag</option>
        <option value="remove">Remove tag</option>
      </select></label
    >
    <form class="d-flex gap-2 my-3" @submit.prevent="page()">
      <input
        v-model="search"
        type="search"
        maxlength="200"
        class="form-control"
        aria-label="Search tags"
        placeholder="Find an existing tag"
        :disabled="busy"
      />
      <AppButton :disabled="busy || loading" type="submit" label="Search" />
    </form>
    <p v-if="loading" role="status">Loading tags…</p>
    <div v-else class="list-group">
      <button
        v-for="tag in items"
        :key="tag.id"
        type="button"
        class="list-group-item list-group-item-action"
        :class="{ active: chosen?.id === tag.id }"
        :aria-pressed="chosen?.id === tag.id"
        :disabled="busy"
        @click="chosen = tag"
      >
        {{ tag.name }}
        <span v-if="detail && tag.assigned" class="badge text-bg-success">Applied</span>
        <small class="d-block"
          >{{ tag.usage }} tagged {{ resource }} ·
          {{ tag.permission_count ?? tag.permissions?.length ?? 0 }} scoped permissions</small
        >
      </button>
      <p v-if="!items.length" class="text-body-secondary">
        No tags match. Create reusable tags in
        <a href="#internal-access">Platform permissions → Tags</a>.
      </p>
    </div>
    <div class="d-flex align-items-center gap-2 my-3">
      <AppButton
        :disabled="busy || loading || offset === 0"
        @click="page(offset - 50)"
        class="btn-sm"
        type="submit"
        label="Previous"
      />
      <span class="small"
        >{{ total ? offset + 1 : 0 }}–{{ Math.min(offset + items.length, total) }} of
        {{ total }}</span
      >
      <AppButton
        :disabled="busy || loading || offset + 50 >= total"
        @click="page(offset + 50)"
        class="btn-sm"
        type="submit"
        label="Next"
      />
    </div>
    <div v-if="chosen" class="border rounded p-3">
      <p>
        <strong>{{ operation === 'add' ? 'Add' : 'Remove' }} “{{ chosen.name }}”</strong>
        {{ operation === 'add' ? 'on' : 'from' }} {{ objectIds.length }} selected {{ resource }}.
      </p>
      <p class="small mb-1">
        Tag changes take effect in tag-scoped read permissions immediately. Other permissions may
        still grant access. Tags do not inherit between applications, accounts and identities.
      </p>
      <p v-if="chosen.permissions?.length" class="small mb-1">
        Permissions using this tag (by object type):
      </p>
      <ul v-if="chosen.permissions?.length" class="small mb-0">
        <li v-for="permission in chosen.permissions" :key="permission.name + permission.resource">
          {{ permission.name }} ({{ permission.resource }} read access)
        </li>
      </ul>
      <p v-else class="small mb-0">No active scoped permissions currently use this tag.</p>
      <p v-if="(chosen.permission_count ?? 0) > 10" class="small mb-0">
        Showing 10 of {{ chosen.permission_count }} permissions.
      </p>
    </div>
    <p v-if="error" role="alert" class="alert alert-danger mt-3">{{ error }}</p>
    <template #footer>
      <AppButton :disabled="busy" @click="open = false" type="submit" label="Cancel" />
      <button
        class="btn"
        :class="operation === 'remove' ? 'btn-danger' : 'btn-primary'"
        :disabled="busy || loading || !chosen"
        @click="save"
      >
        {{ busy ? 'Saving…' : operation === 'add' ? 'Add tag' : 'Remove tag' }}
      </button>
    </template>
  </AppDialog>
</template>
