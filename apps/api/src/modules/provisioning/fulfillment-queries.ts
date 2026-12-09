import { validOffset } from '../../platform/validation/pagination';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { EntityManager } from 'typeorm';
import { personalWorkScope } from '../../platform/security/work-scope';

// Every read, including filters and direct links, uses the same authorized scope.
const from = `FROM provisioning_operations p
  JOIN applications a ON a.tenant_id=p.tenant_id AND a.id=p.application_id
  LEFT JOIN identities i ON i.tenant_id=p.tenant_id AND i.id=p.identity_id
  JOIN users u ON u.tenant_id=p.tenant_id AND u.id=$2`;
const visibility = `p.tenant_id=$1
  AND (p.request_item_id IS NOT NULL OR p.certification_item_id IS NOT NULL)
  AND ((platform_is_admin(u.tenant_id,u.id) AND NOT $3::boolean) OR EXISTS (
    SELECT 1 FROM identities me WHERE me.tenant_id=u.tenant_id AND me.id=u.identity_id AND me.status='active'
    AND (me.id=p.owner_identity_id OR EXISTS (
      SELECT 1 FROM workgroup_members w WHERE w.tenant_id=me.tenant_id
      AND w.identity_id=me.id AND w.workgroup_id=p.owner_workgroup_id))))`;
const state = `CASE WHEN p.fulfillment='verified' THEN 'verified'
  WHEN p.status='failed' OR p.fulfillment IN ('manual','needs_account','failed') THEN 'needs_attention'
  WHEN p.fulfillment='awaiting_verification' THEN 'awaiting_verification'
  ELSE 'in_progress' END`;
const effectiveStatus = `CASE WHEN p.status='failed' AND p.fulfillment<>'verified' THEN 'failed' ELSE p.fulfillment END`;
const summary = `p.id,p.application_id,p.identity_id,p.account_id,p.created_at,p.status,p.fulfillment,
  p.payload->>'requestAction' AS request_action,p.payload->>'accountType' AS account_type,
  a.name AS application_name,i.display_name AS identity_name,
  (SELECT z.name FROM authorizations z WHERE z.tenant_id=p.tenant_id AND z.application_id=p.application_id
    AND z.id IN (SELECT jsonb_array_elements_text(COALESCE(p.payload->'authorizationIds','[]'::jsonb))::uuid)
    ORDER BY z.name,z.id LIMIT 1) AS access_name,
  jsonb_array_length(COALESCE(p.payload->'authorizationIds','[]'::jsonb)) AS access_count`;
const statuses = [
  'pending',
  'unverified',
  'manual',
  'needs_account',
  'failed',
  'awaiting_verification',
  'verified',
];
const groups = ['needs_attention', 'in_progress', 'awaiting_verification', 'verified'];
export function fulfillmentPage(search: unknown = '', rawOffset: unknown = '0') {
  if (
    typeof search !== 'string' ||
    (typeof rawOffset !== 'string' && typeof rawOffset !== 'number')
  )
    throw new BadRequestException('Invalid fulfillment search or offset');
  const offset = Number(rawOffset);
  if (search.length > 200 || !validOffset(offset, 10000000))
    throw new BadRequestException('Invalid fulfillment search or offset');
  return { search: search.trim(), offset, limit: 25 };
}
function match(value: string) {
  return `%${value.replace(/[!%_]/g, '!$&')}%`;
}
export async function fulfillmentQueue(
  m: EntityManager,
  tenant: string,
  actor: string,
  query: Record<string, string>,
) {
  const { search, offset, limit } = fulfillmentPage(query.search, query.offset);
  const group = query.group || 'needs_attention';
  if (
    !groups.includes(group) ||
    (query.status && !statuses.includes(query.status)) ||
    (query.applicationId && !isUUID(query.applicationId))
  )
    throw new BadRequestException('Invalid fulfillment filter');
  const args = [
    tenant,
    actor,
    personalWorkScope(query.scope),
    match(search),
    query.applicationId || null,
    query.status || null,
  ];
  const where = `${visibility}
    AND ($5::uuid IS NULL OR p.application_id=$5::uuid)
    AND ($6::text IS NULL OR (${effectiveStatus})=$6)
    AND (i.display_name ILIKE $4 ESCAPE '!' OR a.name ILIKE $4 ESCAPE '!' OR EXISTS (
      SELECT 1 FROM authorizations z WHERE z.tenant_id=p.tenant_id AND z.application_id=p.application_id
      AND z.id IN (SELECT jsonb_array_elements_text(COALESCE(p.payload->'authorizationIds','[]'::jsonb))::uuid)
      AND z.name ILIKE $4 ESCAPE '!'))`;
  const counts = Object.fromEntries(groups.map((key) => [key, 0]));
  for (const row of await m.query(
    `SELECT (${state}) AS bucket,count(*)::int AS count ${from} WHERE ${where} GROUP BY 1`,
    args,
  ))
    counts[row.bucket] = row.count;
  const items = await m.query(
    `SELECT ${summary} ${from} WHERE ${where} AND (${state})=$7
    ORDER BY p.created_at ASC,p.id ASC LIMIT 25 OFFSET $8`,
    [...args, group, offset],
  );
  return { items, total: counts[group], counts, offset, limit };
}
export async function fulfillmentDetail(
  m: EntityManager,
  tenant: string,
  actor: string,
  id: string,
  scope?: string,
) {
  const [row] = await m.query(
    `SELECT ${summary},p.error,p.attested_at,p.verified_at,p.finished_at,
    p.attestation,p.origin,p.attempts,p.owner_identity_id,p.owner_workgroup_id,
    owner.display_name AS owner_name,w.name AS owner_workgroup_name,acc.username AS account_name,
    ri.request_id,p.certification_item_id,
    ci.campaign_id,
    (SELECT count(*)::int FROM authorizations z WHERE z.tenant_id=p.tenant_id AND z.application_id=p.application_id
      AND z.id IN (SELECT jsonb_array_elements_text(COALESCE(p.payload->'authorizationIds','[]'::jsonb))::uuid)) AS entitlement_count
    ${from}
    LEFT JOIN identities owner ON owner.tenant_id=p.tenant_id AND owner.id=p.owner_identity_id
    LEFT JOIN workgroups w ON w.tenant_id=p.tenant_id AND w.id=p.owner_workgroup_id
    LEFT JOIN accounts acc ON acc.tenant_id=p.tenant_id AND acc.id=p.account_id
    LEFT JOIN access_request_items ri ON ri.tenant_id=p.tenant_id AND ri.id=p.request_item_id
    LEFT JOIN certification_items ci ON ci.tenant_id=p.tenant_id AND ci.id=p.certification_item_id
    WHERE ${visibility} AND p.id=$4`,
    [tenant, actor, personalWorkScope(scope), id],
  );
  if (!row) throw new NotFoundException('Fulfillment operation not found');
  return row;
}
export async function fulfillmentEntitlements(
  m: EntityManager,
  tenant: string,
  actor: string,
  id: string,
  query: Record<string, string>,
) {
  const { search, offset, limit } = fulfillmentPage(query.search, query.offset);
  // Authorize even when the operation has no entitlements or the search has no matches.
  await fulfillmentDetail(m, tenant, actor, id, query.scope);
  const where = `FROM provisioning_operations p JOIN authorizations z ON z.tenant_id=p.tenant_id
    AND z.application_id=p.application_id
    AND z.id IN (SELECT jsonb_array_elements_text(COALESCE(p.payload->'authorizationIds','[]'::jsonb))::uuid)
    WHERE p.tenant_id=$1 AND p.id=$2 AND z.name ILIKE $3 ESCAPE '!'`;
  const args = [tenant, id, match(search)];
  const [count] = await m.query(`SELECT count(*)::int AS total ${where}`, args);
  const items = await m.query(
    `SELECT z.id,z.name,
    (SELECT (e->>'present')::boolean FROM jsonb_array_elements(COALESCE(p.payload->'expectations','[]'::jsonb)) e
      WHERE e->>'id'=z.id::text LIMIT 1) AS present
    ${where} ORDER BY z.name,z.id LIMIT 25 OFFSET $4`,
    [...args, offset],
  );
  return { items, total: count.total, offset, limit };
}
export async function fulfillmentApplications(
  m: EntityManager,
  tenant: string,
  actor: string,
  query: Record<string, string>,
) {
  const { search, offset, limit } = fulfillmentPage(query.search, query.offset);
  const args = [tenant, actor, personalWorkScope(query.scope), match(search)];
  const where = `${from} WHERE ${visibility} AND a.name ILIKE $4 ESCAPE '!'`;
  const [count] = await m.query(`SELECT count(DISTINCT a.id)::int AS total ${where}`, args);
  const items = await m.query(
    `SELECT DISTINCT a.id,a.name ${where} ORDER BY a.name,a.id LIMIT 25 OFFSET $5`,
    [...args, offset],
  );
  return { items, total: count.total, offset, limit };
}
