import { computed, ref } from 'vue';

/** Callers choose the persisted projection; transient UI state stays outside the snapshot. */
export function useDraft(snapshot: () => string, initial = '') {
  const saved = ref(initial);
  const dirty = computed(() => snapshot() !== saved.value);
  function remember() {
    saved.value = snapshot();
  }
  function restore<T>(apply: (value: T) => void) {
    apply(JSON.parse(saved.value) as T);
  }
  return { saved, dirty, remember, restore };
}
