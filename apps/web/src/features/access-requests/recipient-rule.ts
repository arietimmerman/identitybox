import type { Catalog, Filter } from '../../shared/query-model';

export type RecipientRule = { type: 'filter'; requesterFilter: Filter; recipientFilter: Filter };
export function unrestricted(filter: Filter) {
  return filter.kind === 'all' && filter.children.length === 0;
}

/** Describe policy scopes using visible field names rather than expression identifiers. */
export function scopeSummary(filter: Filter, catalog: Catalog, dataset = 'identities'): string {
  if ('children' in filter) {
    if (!filter.children.length)
      return filter.kind === 'any'
        ? dataset === 'identities'
          ? 'No people'
          : 'No records'
        : dataset === 'identities'
          ? 'All active people'
          : 'All records';
    const parts = filter.children.map((child) => scopeSummary(child, catalog, dataset));
    if (filter.kind === 'not') return `Not (${parts[0]})`;
    return parts.length === 1
      ? parts[0]
      : `(${parts.join(filter.kind === 'any' ? ' or ' : ' and ')})`;
  }
  if (filter.kind === 'relation') {
    const relation = catalog[dataset]?.relations[filter.relation];
    if (!relation) return 'Related-record conditions';
    const detail = unrestricted(filter.filter)
      ? ''
      : `: ${scopeSummary(filter.filter, catalog, relation.target)}`;
    return `${relation.label}: ${filter.mode === 'none' ? 'no matching records' : filter.mode === 'count' ? `${operatorLabel(filter.op ?? 'gte')} ${filter.value} matching records` : 'at least one matching record'}${detail}`;
  }
  const field = catalog[dataset]?.fields.find((field) => field.key === filter.field);
  if (!field) return 'Identity conditions';
  const val = Array.isArray(filter.value)
    ? filter.value.map(String).join(', ')
    : String(filter.value ?? '');
  return `${field.label} ${operatorLabel(filter.op)}${['empty', 'notEmpty', 'isNull', 'notNull'].includes(filter.op) ? '' : ` ${val}`}`;
}
function operatorLabel(op: string) {
  return (
    (
      {
        eq: 'is',
        ne: 'is not',
        contains: 'contains',
        startsWith: 'starts with',
        in: 'is one of',
        has: 'contains value',
        empty: 'is empty',
        notEmpty: 'is not empty',
        isNull: 'is missing',
        notNull: 'is present',
        gt: 'greater than',
        gte: 'at least',
        lt: 'less than',
        lte: 'at most',
      } as Record<string, string>
    )[op] ?? op
  );
}
