<script setup lang="ts">
import AppButton from './AppButton.vue';
withDefaults(
  defineProps<{
    total: number;
    offset: number;
    limit?: number;
    count: number;
    disabled?: boolean;
    label?: string;
    hasMore?: boolean;
  }>(),
  { hasMore: undefined, limit: 50, label: 'Results pages' },
);
defineEmits<{ page: [offset: number] }>();
</script>
<template>
  <nav
    class="d-flex flex-wrap align-items-center justify-content-between gap-3 p-3 border-top"
    :aria-label="label"
  >
    <span class="small text-body-secondary" role="status">{{
      hasMore !== undefined
        ? `${offset + count} shown`
        : total
          ? `${offset + 1}–${Math.min(offset + count, total)} of ${total.toLocaleString()}`
          : '0 results'
    }}</span>
    <div class="d-flex align-items-center gap-2">
      <AppButton
        :disabled="disabled || offset === 0"
        @click="$emit('page', Math.max(0, offset - limit))"
        class="btn-sm"
        label="Previous"
      />
      <span v-if="hasMore === undefined" class="small"
        >{{ Math.floor(offset / limit) + 1 }} / {{ Math.max(1, Math.ceil(total / limit)) }}</span
      >
      <AppButton
        :disabled="disabled || (hasMore === undefined ? offset + limit >= total : !hasMore)"
        @click="$emit('page', offset + limit)"
        class="btn-sm"
        label="Next"
      />
    </div>
  </nav>
</template>
