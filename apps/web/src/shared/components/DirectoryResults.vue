<script setup lang="ts">
import AppButton from './AppButton.vue';
import DirectoryPager from './DirectoryPager.vue';
withDefaults(
  defineProps<{
    busy: boolean;
    error: string;
    count: number;
    total: number;
    offset: number;
    limit?: number;
    empty?: string;
    label?: string;
    hasMore?: boolean;
  }>(),
  { hasMore: undefined, limit: 50, empty: 'No matching items.', label: 'Results pages' },
);
defineEmits<{ page: [offset: number]; retry: [] }>();
</script>
<template>
  <div :aria-busy="busy">
    <div v-if="error" class="alert alert-danger" role="alert">
      {{ error }}
      <AppButton @click="$emit('retry')" class="btn-sm" label="Try again" />
    </div>
    <p v-else-if="busy" role="status">Loading…</p>
    <p v-else-if="!count" class="text-body-secondary">{{ empty }}</p>
    <slot v-else />
    <DirectoryPager
      :total="total"
      :offset="offset"
      :count="count"
      :limit="limit"
      :label="label"
      :has-more="hasMore"
      :disabled="busy || !!error"
      @page="$emit('page', $event)"
    />
  </div>
</template>
