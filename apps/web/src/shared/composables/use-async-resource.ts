import { onScopeDispose, ref, shallowRef } from 'vue';

/** A scoped resource: only the latest request may publish data or an error. */
export function useAsyncResource<T>(fallback: string) {
  const data = shallowRef<T>(),
    busy = ref(false),
    error = ref('');
  let revision = 0;
  let disposed = false;
  function invalidate() {
    revision++;
    busy.value = false;
  }
  async function load(fetch: () => Promise<T>, quiet = false): Promise<T | undefined> {
    if (disposed) return;
    const current = ++revision;
    busy.value = !quiet;
    error.value = '';
    try {
      const value = await fetch();
      if (current !== revision || disposed) return;
      data.value = value;
      return value;
    } catch (failure) {
      if (current === revision && !disposed)
        error.value = failure instanceof Error ? failure.message : fallback;
    } finally {
      if (current === revision) busy.value = false;
    }
  }
  onScopeDispose(() => {
    disposed = true;
    invalidate();
  });
  return { data, busy, error, load, invalidate };
}
