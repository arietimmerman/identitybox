<script setup lang="ts" generic="T">
import AppButton from './AppButton.vue';
import { ref, watch } from 'vue';
import type { Page } from '../api/api-client';
import { usePagedQuery } from '../composables/use-paged-query';
import AppDialog from './AppDialog.vue';
import DirectoryResults from './DirectoryResults.vue';
const props = withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    fetch: (search: string, offset: number) => Promise<Page<T> & { hasMore?: boolean }>;
    itemKey: (item: T) => string;
    itemLabel: (item: T) => string;
    selectedKeys?: string[];
    multiple?: boolean;
    max?: number;
    limit?: number;
    filters?: unknown;
    searchLabel?: string;
    disabled?: boolean;
    pageLabel?: string;
  }>(),
  { limit: 50, searchLabel: 'Search', selectedKeys: () => [] },
);
const emit = defineEmits<{ close: []; select: [item: T]; toggle: [item: T] }>();
const search = ref('');
const hasMore = ref<boolean>();
const query = usePagedQuery<T, Page<T> & { hasMore?: boolean }>({
  limit: props.limit,
  onPage: (page) => {
    hasMore.value = page.hasMore;
  },
  errorMessage: 'Unable to load options',
  fetch: (offset) => props.fetch(search.value.trim(), offset),
});
const { items, total, offset, busy, error } = query;
function selected(item: T) {
  return props.selectedKeys.includes(props.itemKey(item));
}
function choose(item: T) {
  if (
    props.disabled ||
    (props.multiple &&
      !selected(item) &&
      props.max !== undefined &&
      props.selectedKeys.length >= props.max)
  )
    return;
  if (props.multiple) emit('toggle', item);
  else {
    emit('select', item);
    emit('close');
  }
}
watch(
  () => props.open,
  (open) => {
    query.cancel();
    if (open) {
      search.value = '';
      items.value = [];
      void query.load(0);
    }
  },
  { immediate: true },
);
watch(search, () => {
  if (props.open) query.schedule();
});
watch(
  () => JSON.stringify(props.filters),
  () => {
    query.cancel();
    items.value = [];
    if (props.open) void query.load(0);
  },
);
</script>
<template>
  <AppDialog :open="open" :title="title" size="large" @close="emit('close')">
    <label class="form-label d-block"
      >{{ searchLabel
      }}<input
        v-model="search"
        class="form-control"
        type="search"
        maxlength="200"
        autocomplete="off"
    /></label>
    <slot name="filters" />
    <DirectoryResults
      v-if="open"
      :busy="busy"
      :error="error"
      :count="items.length"
      :total="total"
      :offset="offset"
      :limit="limit"
      :label="pageLabel"
      :has-more="hasMore"
      @page="query.load"
      @retry="query.load(offset)"
    >
      <ul class="list-group list-group-flush">
        <li v-for="item in items" :key="itemKey(item)" class="list-group-item p-0">
          <button
            type="button"
            class="list-group-item list-group-item-action d-flex align-items-center gap-3 text-start"
            :class="{ active: selected(item) }"
            :aria-pressed="selected(item)"
            :aria-label="itemLabel(item)"
            :disabled="
              disabled ||
              (multiple && !selected(item) && max !== undefined && selectedKeys.length >= max)
            "
            @click="choose(item)"
          >
            <slot :item="item" :selected="selected(item)">{{ itemLabel(item) }}</slot>
          </button>
        </li>
      </ul>
    </DirectoryResults>
    <template #footer
      ><AppButton @click="emit('close')" variant="secondary" :label="multiple ? 'Done' : 'Close'"
    /></template>
  </AppDialog>
</template>
