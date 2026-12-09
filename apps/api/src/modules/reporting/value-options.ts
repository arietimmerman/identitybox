import { EntityManager } from 'typeorm';
import { Catalog, fail } from './query';

export async function addValueExamples(m: EntityManager, tenant: string, catalog: Catalog) {
  const defaults = ['active', 'inactive', 'archived'];
  const examples: Record<string, Record<string, string[]>> = {
    accessRequests: {
      status: ['pending', 'approved', 'rejected', 'cancelled', 'partial'],
      action: ['grant', 'remove'],
    },
    requestItems: {
      status: ['pending', 'approved', 'rejected', 'cancelled'],
      action: ['grant', 'remove'],
      targetType: ['role', 'authorization'],
    },
    approvals: { status: ['waiting', 'pending', 'approved', 'rejected', 'skipped'] },
    identities: { status: defaults },
    accounts: {
      status: ['active', 'disabled', 'locked', 'deleted', 'unknown'],
      kind: ['personal', 'service', 'shared'],
    },
    roles: { status: defaults, kind: ['business', 'technical'] },
    applications: { status: defaults },
    entitlements: { status: defaults },
  };
  const types: { key: string; statuses: string[] }[] = await m.query(
    'SELECT key,statuses FROM identity_types WHERE tenant_id=$1 ORDER BY key',
    [tenant],
  );
  if (types.length) {
    examples.identities.kind = types.map((t) => t.key);
    examples.identities.status = [...new Set(types.flatMap((t) => t.statuses))];
  }
  for (const [key, dataset] of Object.entries(catalog))
    for (const f of dataset.fields)
      f.examples = f.type === 'boolean' ? [true, false] : examples[key]?.[f.key];
}

/** Only allowlisted field expressions can enter SQL. All values stay bound. */
export async function storedValueOptions(
  m: EntityManager,
  tenant: string,
  catalog: Catalog,
  dataset: string,
  key: string,
  search: string,
) {
  const data = Object.hasOwn(catalog, dataset) ? catalog[dataset] : undefined;
  const field = data?.fields.find((f) => f.key === key);
  if (!data || !field) return fail('Choose a supported dataset and field');
  if (field.type === 'date') return { items: [], more: false };
  const params: unknown[] = [tenant];
  const bind = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  const value = field.sql('root', bind);
  const known = bind(JSON.stringify(field.examples ?? []));
  const pattern = bind(`%${search.replace(/[\\%_]/g, '\\$&')}%`);
  const type = bind(field.type);
  await m.query("SET LOCAL statement_timeout = '2000ms'");
  const rows: { value: string | number | boolean }[] = await m.query(
    `
    WITH observed AS (
      SELECT to_jsonb(${value}) AS value FROM ${data.table} root WHERE root.tenant_id=$1
    ), scalar_values AS (
      SELECT item AS value FROM observed
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(value)='array' THEN value ELSE jsonb_build_array(value) END) item
    ), suggestions AS (
      SELECT value FROM scalar_values UNION ALL SELECT jsonb_array_elements(${known}::jsonb)
    )
    SELECT DISTINCT value FROM suggestions
    WHERE jsonb_typeof(value)=${type} AND value #>> '{}' <> '' AND length(value #>> '{}') <= 2000 AND value #>> '{}' ILIKE ${pattern}
    ORDER BY value LIMIT 51`,
    params,
  );
  return { items: rows.slice(0, 50).map((r) => r.value), more: rows.length > 50 };
}
