import { nextTick, onMounted, onScopeDispose, watch, type Ref } from 'vue';
import { directoryHash, directoryOffset, readDirectoryQuery } from '../directory-query';

/** Keeps directory filters and detail navigation shareable, without losing the return page. */
export function useDirectoryRoute(
  section: string,
  fields: Record<string, Ref<string>>,
  options: {
    selectedId: Ref<string>;
    offset: Ref<number>;
    load: (offset: number) => Promise<void>;
    cancel: () => void;
    schedule: () => void;
    onRoute?: () => void;
  },
) {
  const filters = () =>
    Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.value.trim()]));
  let disposed = false;
  function route() {
    options.cancel();
    options.onRoute?.();
    const [path] = location.hash.split('?');
    const prefix = `#${section}/`;
    options.selectedId.value = path.startsWith(prefix)
      ? decodeURIComponent(path.slice(prefix.length))
      : '';
    const values = readDirectoryQuery(location.hash, [...Object.keys(fields), 'offset']);
    for (const [key, field] of Object.entries(fields)) field.value = values[key];
    options.offset.value = directoryOffset(values.offset);
    void nextTick(() => {
      if (disposed) return;
      options.cancel();
      void options.load(options.selectedId.value ? 0 : options.offset.value);
    });
  }
  function sync(offset: number) {
    if (options.selectedId.value) return;
    options.offset.value = offset;
    history.replaceState(null, '', directoryHash(section, filters(), offset));
  }
  function open(id = '') {
    location.hash = directoryHash(
      id ? `${section}/${encodeURIComponent(id)}` : section,
      filters(),
      options.offset.value,
    );
  }
  watch(Object.values(fields), () => {
    options.cancel();
    if (!options.selectedId.value) options.schedule();
  });
  onMounted(() => {
    route();
    window.addEventListener('hashchange', route);
  });
  onScopeDispose(() => {
    disposed = true;
    window.removeEventListener('hashchange', route);
  });
  return { filters, sync, open };
}
