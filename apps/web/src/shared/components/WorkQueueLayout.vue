<script setup lang="ts">
import AppButton from './AppButton.vue';
defineProps<{
  showList: boolean;
  busy?: boolean;
  listLabel: string;
  browseLabel: string;
  returnLabel: string;
}>();
const emit = defineEmits<{ 'update:showList': [value: boolean] }>();
</script>
<template>
  <div class="work-queue" :aria-busy="busy">
    <AppButton
      :disabled="busy"
      :aria-expanded="showList"
      @click="emit('update:showList', !showList)"
      class="btn-sm d-lg-none mb-3"
      type="submit"
      :label="showList ? returnLabel : browseLabel"
    />
    <div class="work-queue-grid">
      <aside
        class="work-queue-list"
        :class="{ 'd-none d-lg-block': !showList }"
        :aria-label="listLabel"
      >
        <slot name="list" />
      </aside>
      <div class="work-queue-detail" :class="{ 'd-none d-lg-block': showList }">
        <slot />
      </div>
    </div>
  </div>
</template>
<style scoped>
.work-queue,
.work-queue-grid,
.work-queue-list,
.work-queue-detail {
  min-width: 0;
  max-width: 100%;
}
.work-queue-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
  align-items: start;
}
@media (min-width: 992px) {
  .work-queue-grid {
    grid-template-columns: minmax(15rem, min(30%, 26rem)) minmax(0, 1fr);
  }
}
.work-queue :deep(.card),
.work-queue :deep(.list-group-item) {
  min-width: 0;
  overflow-wrap: anywhere;
}
.work-queue-list :deep(.list-group-flush) {
  max-height: 65vh;
  overflow-y: auto;
}
.work-queue-list :deep(.list-group-item) {
  border-inline-start: 3px solid transparent;
  text-align: start;
}
.work-queue-list :deep(.list-group-item[aria-current='true']) {
  background: var(--bs-primary-bg-subtle, #cfe2ff);
  color: var(--bs-body-color);
  border-inline-start-color: var(--bs-primary);
}
.work-queue-list :deep(.list-group-item:focus-visible) {
  outline: 2px solid var(--bs-primary);
  outline-offset: -3px;
}
.work-queue-detail :deep(.work-item-navigation) {
  border-bottom: 1px solid var(--bs-border-color);
  padding-bottom: 1rem;
  margin-bottom: 1rem;
}
</style>
