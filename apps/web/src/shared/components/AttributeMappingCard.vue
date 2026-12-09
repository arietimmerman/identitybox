<script setup lang="ts">
defineProps<{ expanded: boolean; disabled?: boolean }>();
defineEmits<{ toggle: [] }>();
</script>

<template>
  <div class="border rounded overflow-hidden my-3">
    <div class="d-flex align-items-center bg-body-tertiary">
      <button
        type="button"
        class="btn btn-light d-flex align-items-center gap-3 flex-grow-1 p-3 text-start rounded-0"
        :aria-expanded="expanded"
        :disabled="disabled"
        @click="$emit('toggle')"
      >
        <span class="flex-grow-1 text-break"><slot name="summary" /></span>
        <span aria-hidden="true">{{ expanded ? '−' : '+' }}</span>
      </button>
      <div v-if="$slots.actions" class="flex-shrink-0 px-3"><slot name="actions" /></div>
    </div>
    <div v-if="expanded" class="px-3 pb-3"><slot /></div>
  </div>
</template>
