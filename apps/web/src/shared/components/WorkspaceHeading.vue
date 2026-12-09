<script setup lang="ts">
import { inject, type Ref } from 'vue';

defineProps<{ context?: string }>();
const group = inject<Readonly<Ref<string>> | null>('workspaceNavigationGroup', null);
</script>

<template>
  <hgroup class="workspace-heading">
    <p v-if="context || group" class="workspace-heading-context">{{ context || group }}</p>
    <h1><slot /></h1>
  </hgroup>
</template>

<style scoped>
.workspace-heading {
  min-width: 0;
  margin: 0 0 0.75rem;
  font-family: var(--bs-body-font-family);
  overflow-wrap: anywhere;
}
.workspace-heading-context {
  margin: 0 0 0.3rem;
  color: var(--bs-secondary-color);
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.4;
}
.workspace-heading h1 {
  margin: 0;
  color: var(--bs-heading-color, var(--bs-body-color));
  font-size: clamp(1.7rem, 1.45rem + 0.8vw, 2.15rem);
  font-weight: 600;
  letter-spacing: -0.025em;
  line-height: 1.15;
}
</style>
