import { createHash } from 'node:crypto';

/** Matches the migration's namespace-derived UUIDv8; only internal object references are mapped. */
export function forkObjectId(destination: string, original: string) {
  const hash = createHash('md5')
    .update(`${destination.toLowerCase()}:${original.toLowerCase()}`)
    .digest('hex');
  const value = hash.slice(0, 12) + '8' + hash.slice(13, 16) + '8' + hash.slice(17);
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}
const references = new Set([
  'id',
  'identityId',
  'accountId',
  'applicationId',
  'authorizationId',
  'roleId',
  'workgroupId',
  'ownerId',
  'tagId',
]);
export function forkNavigation(destination: string, hash: string) {
  if (hash.length > 2000 || !/^#[a-z][a-z0-9-]*(?:\?[^#]*)?$/.test(hash)) return '';
  const [section, raw] = hash.split('?');
  const query = new URLSearchParams(raw);
  for (const [key, value] of query)
    if (references.has(key) && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))
      query.set(key, forkObjectId(destination, value));
  return section + (query.size ? '?' + query : '');
}
