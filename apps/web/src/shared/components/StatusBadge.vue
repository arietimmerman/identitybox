<script setup lang="ts">
import { computed } from 'vue';
const props = defineProps<{ status: string; label?: string }>();
const appearance = computed(() => {
  switch (props.status.toLowerCase()) {
    case 'succeeded':
    case 'completed':
    case 'active':
    case 'keep':
    case 'connected':
    case 'enabled':
    case 'requestable':
    case 'verified':
      return 'text-bg-success';
    case 'failed':
    case 'error':
      return 'text-bg-danger';
    case 'running':
    case 'in_progress':
    case 'revoke':
    case 'manual':
    case 'needs_account':
    case 'awaiting_verification':
      return 'text-bg-warning';
    default:
      return 'text-bg-secondary';
  }
});
</script>
<template>
  <span
    class="d-inline-block rounded-pill px-2 py-1 small fw-medium text-capitalize text-nowrap"
    :class="appearance"
  >
    {{ label ?? status.replaceAll('_', ' ') }}
  </span>
</template>
