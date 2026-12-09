/** Stable, shareable directory filters inside the application's hash navigation. */
export function readDirectoryQuery(hash: string, keys: readonly string[]) {
  const params = new URLSearchParams(hash.split('?')[1] ?? '');
  return Object.fromEntries(keys.map((key) => [key, params.get(key) ?? '']));
}
export function directoryHash(section: string, filters: Record<string, string>, offset = 0) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  if (offset) params.set('offset', String(offset));
  return `#${section}${params.size ? `?${params}` : ''}`;
}
export function directoryOffset(value: string) {
  const offset = Number(value);
  return Number.isSafeInteger(offset) && offset >= 0 && offset <= 10000000 ? offset : 0;
}
