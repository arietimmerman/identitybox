import { EntityManager } from 'typeorm';
import { identityFilter } from '../identities/identity-filter';
import type { Identity } from '../identities/identity.entity';
import type { Delegation } from './access-requests.policy';

type Selection = Pick<Awaited<ReturnType<typeof identityFilter>>, 'countSql' | 'params'>;
export type RecipientFilterSelection = { requester: Selection; recipient: Selection };

export async function recipientFilterSelections(
  m: EntityManager,
  tenant: string,
  delegation: Delegation[],
): Promise<RecipientFilterSelection[]> {
  const selections: RecipientFilterSelection[] = [];
  for (const rule of delegation) {
    if (rule.type !== 'filter') continue;
    selections.push({
      requester: await identityFilter(m, tenant, rule.requesterFilter),
      recipient: await identityFilter(m, tenant, rule.recipientFilter),
    });
  }
  return selections;
}

/** Eligibility is applied before search and pagination, without loading the tenant directory. */
export function recipientOptionsQuery(
  tenant: string,
  requester: Pick<Identity, 'id' | 'attributes'>,
  allowSelf: boolean,
  delegation: Delegation[],
  search: string,
  offset: number,
  id?: string,
  selections: RecipientFilterSelection[] = [],
) {
  const parameters: unknown[] = [tenant, requester.id, allowSelf];
  const bind = (value: unknown) => {
    parameters.push(value);
    return `$${parameters.length}`;
  };
  const hierarchy = delegation.some(
    (rule) => rule.type === 'manager' && rule.depth === 'hierarchy',
  );
  const criteria: string[] = [];
  if (delegation.some((rule) => rule.type === 'owner'))
    criteria.push(
      '(i.owner_identity_id=$2 OR EXISTS(SELECT 1 FROM workgroup_members w WHERE w.tenant_id=$1 AND w.workgroup_id=i.owner_workgroup_id AND w.identity_id=$2))',
    );
  if (hierarchy) criteria.push('i.id IN (SELECT id FROM descendants)');
  else if (delegation.some((rule) => rule.type === 'manager')) criteria.push('i.manager_id = $2');
  for (const rule of delegation) {
    if (rule.type !== 'attribute') continue;
    const value = requester.attributes?.[rule.key];
    if (value == null) continue;
    criteria.push(`i.attributes -> ${bind(rule.key)} = ${bind(JSON.stringify(value))}::jsonb`);
  }
  const append = (selection: Selection) => {
    const offset = parameters.length;
    parameters.push(...selection.params);
    return selection.countSql.replace(/\$(\d+)/g, (_, index) => `$${offset + Number(index)}`);
  };
  for (const selection of selections) {
    const requester = append(selection.requester),
      recipient = append(selection.recipient);
    criteria.push(`($2 IN (${requester}) AND i.id IN (${recipient}))`);
  }
  const rawTerm = search.trim();
  const term = rawTerm.replace(/[!%_]/g, '!$&');
  const searchClause = term
    ? `AND (i.display_name ILIKE ${bind(rawTerm.length >= 3 ? `%${term}%` : `${term}%`)} ESCAPE '!' OR i.email ILIKE $${parameters.length} ESCAPE '!')`
    : '';
  const idClause = id ? `AND i.id = ${bind(id)}::uuid` : '';
  const offsetParameter = bind(offset);
  const sql = `WITH RECURSIVE ${
    hierarchy
      ? `descendants AS (
    SELECT i.id, 1 AS depth, ARRAY[$2::uuid, i.id] AS path
    FROM identities i WHERE i.tenant_id = $1 AND i.manager_id = $2 AND i.id <> $2
    UNION ALL
    SELECT i.id, d.depth + 1, d.path || i.id
    FROM descendants d JOIN identities i ON i.manager_id = d.id AND i.tenant_id = $1
    WHERE d.depth < 1000 AND NOT i.id = ANY(d.path)
  ),`
      : ''
  } eligible AS (
    SELECT i.id, i.display_name AS "displayName", i.email
    FROM identities i
    WHERE i.tenant_id = $1 AND i.status = 'active'
      AND ((i.id = $2 AND $3::boolean) OR (i.id <> $2 AND (${criteria.join(' OR ') || 'false'})))
      ${searchClause} ${idClause}
  ), page AS (
    SELECT * FROM eligible ORDER BY lower("displayName"), id OFFSET ${offsetParameter} LIMIT 50
  )
  SELECT (SELECT count(*)::int FROM eligible) AS total,
    COALESCE((SELECT json_agg(p ORDER BY lower(p."displayName"), p.id) FROM page p), '[]'::json) AS items`;
  return { sql, parameters };
}
