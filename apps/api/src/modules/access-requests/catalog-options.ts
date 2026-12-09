export type CatalogItem = {
  targetType: 'role' | 'authorization';
  targetId: string;
  name: string;
  description: string | null;
  application: string | null;
  workflowId: string;
};

export function catalogOptionsQuery(
  tenant: string,
  search: string,
  type: string,
  application: string,
  offset: number,
) {
  const escape = (value: string) => value.trim().replace(/[!%_]/g, '!$&');
  const pattern = (value: string) =>
    value.trim().length >= 3 ? `%${escape(value)}%` : `${escape(value)}%`;
  return {
    parameters: [
      tenant,
      type,
      search.trim(),
      pattern(search),
      application.trim(),
      pattern(application),
      offset,
    ],
    sql: `WITH requestable AS (
      SELECT 'role'::text AS "targetType", r.id AS "targetId", r.name, r.description, NULL::text AS application, b.workflow_id AS "workflowId"
      FROM roles r JOIN access_workflow_bindings b ON b.tenant_id=r.tenant_id AND b.target_role_id=r.id AND b.action='grant'
      JOIN access_workflows w ON w.tenant_id=b.tenant_id AND w.id=b.workflow_id AND w.active=true
      WHERE r.tenant_id=$1 AND r.status='active' AND $2 IN ('all','role') AND $5=''
      UNION ALL
      SELECT 'authorization'::text, t.id, t.name, t.description, a.name, b.workflow_id
      FROM authorizations t JOIN applications a ON a.tenant_id=t.tenant_id AND a.id=t.application_id
      JOIN access_workflow_bindings b ON b.tenant_id=t.tenant_id AND b.target_authorization_id=t.id AND b.action='grant'
      JOIN access_workflows w ON w.tenant_id=b.tenant_id AND w.id=b.workflow_id AND w.active=true
      WHERE t.tenant_id=$1 AND t.status='active' AND $2 IN ('all','authorization') AND ($5='' OR a.name ILIKE $6 ESCAPE '!')
    ), matching AS (
      SELECT * FROM requestable WHERE $3='' OR name ILIKE $4 ESCAPE '!' OR description ILIKE $4 ESCAPE '!'
    ), page AS (
      SELECT * FROM matching ORDER BY lower(name), "targetType", "targetId" LIMIT 50 OFFSET $7
    )
    SELECT (SELECT count(*)::int FROM matching) AS total,
      COALESCE((SELECT json_agg(p ORDER BY lower(p.name),p."targetType",p."targetId") FROM page p), '[]'::json) AS items`,
  };
}
