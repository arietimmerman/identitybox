import { initial, empty, type Definition, type Filter } from './query-model';
export type DirectoryDataset = 'accounts' | 'workgroups';
export function directoryDefinition(
  dataset: DirectoryDataset,
  fields: Record<string, string>,
): Definition {
  const definition = initial(dataset),
    children: Filter[] = [];
  if (dataset === 'accounts') {
    for (const relation of ['application', 'identity']) {
      const value = fields[relation + 'Id'];
      if (value)
        children.push({
          kind: 'relation',
          relation,
          mode: 'any',
          filter: { kind: 'condition', field: 'id', op: 'eq', value },
        });
    }
    for (const field of ['status', 'accountType']) {
      if (fields[field])
        children.push({ kind: 'condition', field, op: 'eq', value: fields[field] });
    }
    if (fields.correlation === 'manual')
      children.push({ kind: 'condition', field: 'manuallyCorrelated', op: 'eq', value: true });
    else if (fields.correlation)
      children.push({
        kind: 'relation',
        relation: 'identity',
        mode: fields.correlation === 'linked' ? 'any' : 'none',
        filter: empty(),
      });
  }
  if (fields.search)
    children.push({
      kind: 'any',
      children: (dataset === 'accounts' ? ['username', 'externalId'] : ['name', 'description']).map(
        (field) => ({ kind: 'condition', field, op: 'contains', value: fields.search }),
      ),
    });
  definition.filter = { kind: 'all', children };
  return definition;
}
export function reportHash(definition: Definition) {
  return '#reports?' + new URLSearchParams({ query: JSON.stringify(definition) });
}
export function formatReportValue(value: unknown) {
  return value == null
    ? '—'
    : Array.isArray(value)
      ? value.join(', ')
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value);
}
