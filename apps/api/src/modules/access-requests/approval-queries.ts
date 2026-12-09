import type { EntityManager } from 'typeorm';

/** Scope and page before hydrating request context. */
export async function pendingApprovals(
  m: EntityManager,
  tenant: string,
  approverId: string,
  search: string,
  offset: number,
) {
  const scope = `FROM access_approvals a
        JOIN access_request_items i ON i.tenant_id=a.tenant_id AND i.id=a.item_id
        JOIN access_requests q ON q.tenant_id=i.tenant_id AND q.id=i.request_id
        JOIN identities recipient ON recipient.tenant_id=i.tenant_id AND recipient.id=i.identity_id
        JOIN identities requester ON requester.tenant_id=q.tenant_id AND requester.id=q.requester_identity_id
        LEFT JOIN roles r ON r.tenant_id=i.tenant_id AND r.id=i.target_role_id
        LEFT JOIN authorizations e ON e.tenant_id=i.tenant_id AND e.id=i.target_authorization_id
        LEFT JOIN applications app ON app.tenant_id=e.tenant_id AND app.id=e.application_id
        WHERE a.tenant_id=$1 AND a.approver_identity_id=$2 AND a.status='pending'
          AND i.status='pending' AND q.status='pending' AND a.step_index=i.current_step`;
  const match = `($3='' OR strpos(lower(concat_ws(' ',recipient.display_name,requester.display_name,
        r.name,e.name,app.name,q.comment)),lower($3))>0)`;
  const parameters = [tenant, approverId, search.trim()];
  const [counts] = await m.query(
    `SELECT count(*)::int AS pending,
        count(*) FILTER(WHERE ${match})::int AS total ${scope}`,
    parameters,
  );
  const approvals = await m.query(
    `SELECT a.id,i.request_id AS "requestId",i.id AS "itemId" ${scope}
        AND ${match} ORDER BY a.created_at,a.id LIMIT 25 OFFSET $4`,
    [...parameters, offset],
  );
  return { counts, approvals };
}
