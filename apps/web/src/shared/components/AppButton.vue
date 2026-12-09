<script setup lang="ts">
withDefaults(
  defineProps<{ label?: unknown; variant?: string; type?: 'button' | 'submit' | 'reset' }>(),
  { variant: 'outline-secondary', type: 'button' },
);
</script>
<template>
  <button :type="type" :class="['btn', `btn-${variant}`]">
    {{ label }}
  </button>
</template>
