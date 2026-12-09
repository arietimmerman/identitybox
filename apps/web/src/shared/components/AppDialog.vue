<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
const props = withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    busy?: boolean;
    size?: 'default' | 'large' | 'fullscreen';
  }>(),
  { busy: false, size: 'default' },
);
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
const titleId = useId();
let returnFocus: HTMLElement | null = null;
let disposed = false;
function restoreFocus() {
  returnFocus?.focus();
  returnFocus = null;
}
watch(
  () => props.open,
  async (opened) => {
    await nextTick();
    if (disposed || opened !== props.open || !dialog.value) return;
    if (opened && !dialog.value.open) {
      returnFocus = document.activeElement as HTMLElement | null;
      dialog.value.showModal();
    } else if (!opened && dialog.value.open) {
      dialog.value.close();
      restoreFocus();
    }
  },
  { immediate: true, flush: 'post' },
);
function requestClose() {
  if (!props.busy) emit('close');
}
function backdrop(event: MouseEvent) {
  if (event.target !== dialog.value || !dialog.value) return;
  const rect = dialog.value.getBoundingClientRect();
  if (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
    requestClose();
}
onBeforeUnmount(() => {
  disposed = true;
  dialog.value?.close();
  restoreFocus();
});
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="app-dialog text-body bg-body border-0 rounded-3 shadow p-0"
      :class="{ 'modal-lg': size === 'large', 'app-dialog-fullscreen': size === 'fullscreen' }"
      :aria-labelledby="titleId"
      :aria-busy="busy"
      @cancel.prevent="requestClose"
      @keydown.esc.prevent.stop="requestClose"
      @click="backdrop"
    >
      <div class="modal-content">
        <div class="modal-header gap-3 p-3 border-bottom">
          <h2 :id="titleId" class="modal-title fs-5">{{ title }}</h2>
          <button
            type="button"
            class="btn-close"
            aria-label="Close dialog"
            :disabled="busy"
            @click="requestClose"
          ></button>
        </div>
        <div class="modal-body p-3"><slot /></div>
        <div v-if="$slots.footer" class="modal-footer p-3 border-top gap-2">
          <slot name="footer" />
        </div>
      </div>
    </dialog>
  </Teleport>
</template>
<style scoped>
/* Keep the native top layer and viewport bounds; Bootstrap supplies the dialog contents. */
.app-dialog {
  width: min(var(--bs-modal-width, 500px), calc(100vw - 2rem));
  max-height: calc(100dvh - 2rem);
}
.app-dialog-fullscreen {
  width: 100vw;
  max-width: none;
  height: 100dvh;
  max-height: none;
  margin: 0;
  border-radius: 0 !important;
}
.app-dialog-fullscreen .modal-content {
  min-height: 100%;
}
.app-dialog-fullscreen .modal-body {
  flex: 1;
  background: var(--bs-tertiary-bg);
}
.app-dialog::backdrop {
  background: rgb(0 0 0 / 50%);
}
</style>
