import { onScopeDispose, ref, shallowRef } from 'vue';
import type { Page } from '../api/api-client';

/** Owns request ordering, debouncing and page correction for a bounded server query. */
export function usePagedQuery<T, P extends Page<T> = Page<T>>(options: {
  fetch: (offset: number) => Promise<P>;
  limit: number;
  errorMessage: string;
  onPage?: (page: P) => void;
}) {
  const items = shallowRef<T[]>([]),
    total = ref(0),
    offset = ref(0);
  const busy = ref(false),
    error = ref('');
  let disposed = false;
  let sequence = 0,
    timer: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    ++sequence;
    clearTimeout(timer);
    busy.value = false;
  }
  async function load(page = offset.value): Promise<void> {
    if (disposed) return;
    clearTimeout(timer);
    const current = ++sequence;
    busy.value = true;
    error.value = '';
    try {
      const result = await options.fetch(page);
      if (current !== sequence) return;
      if (page > 0 && page >= result.total) {
        return await load(
          Math.max(0, Math.floor((result.total - 1) / options.limit) * options.limit),
        );
      }
      items.value = result.items;
      total.value = result.total;
      offset.value = result.offset ?? page;
      options.onPage?.(result);
    } catch (failure) {
      if (current === sequence)
        error.value = failure instanceof Error ? failure.message : options.errorMessage;
    } finally {
      if (current === sequence) busy.value = false;
    }
  }
  function schedule(page = 0, delay = 250) {
    if (disposed) return;
    cancel();
    busy.value = true;
    timer = setTimeout(() => void load(page), delay);
  }
  onScopeDispose(() => {
    disposed = true;
    cancel();
  });
  return { items, total, offset, busy, error, load, cancel, schedule };
}
