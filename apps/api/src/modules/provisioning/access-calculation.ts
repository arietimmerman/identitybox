/** Current effective grants only: $1 is tenant, $2 is identity.
 * Compose inside WITH RECURSIVE in the caller's tenant transaction. Keep proposed
 * access, reconciliation scope, certification snapshots and SoD separate.
 * UNION terminates cycles and collapses diamond paths without losing origins.
 */
export const accessCalculationCtes = `assignments AS (
  SELECT a.*, r.name,
    role_accepts_identity_type($1,a.role_id,(SELECT kind FROM identities WHERE tenant_id=$1 AND id=$2)) AS effective
  FROM role_assignments a JOIN roles r ON r.tenant_id=a.tenant_id AND r.id=a.role_id
  WHERE a.tenant_id=$1 AND a.identity_id=$2 AND a.status='active'
    AND a.valid_from<=now() AND (a.valid_until IS NULL OR a.valid_until>now())
), grant_tree(assignment_id,root_role_id,role_id) AS (
  SELECT id,role_id,role_id FROM assignments WHERE effective
  UNION SELECT t.assignment_id,t.root_role_id,ri.included_role_id FROM grant_tree t
    JOIN role_inclusions ri ON ri.tenant_id=$1 AND ri.role_id=t.role_id
), contributing_grants AS (
  SELECT aa.id AS assignment_id,'authorization'::text AS assignment_type,
    NULL::uuid AS root_role_id,a.id AS authorization_id,a.application_id,
    COALESCE(a.provisioning_account_type,p.provisioning_policy->>'defaultAccountType') AS account_type
  FROM authorization_assignments aa
  JOIN authorizations a ON a.tenant_id=aa.tenant_id AND a.id=aa.authorization_id
  JOIN applications p ON p.tenant_id=a.tenant_id AND p.id=a.application_id
  WHERE aa.tenant_id=$1 AND aa.identity_id=$2 AND aa.status='active' AND a.status='active'
    AND aa.valid_from<=now() AND (aa.valid_until IS NULL OR aa.valid_until>now())
  UNION
  SELECT t.assignment_id,'role'::text,t.root_role_id,a.id,a.application_id,
    COALESCE(ra.account_type,a.provisioning_account_type,p.provisioning_policy->>'defaultAccountType')
  FROM grant_tree t JOIN role_authorizations ra ON ra.tenant_id=$1 AND ra.role_id=t.role_id
  JOIN authorizations a ON a.tenant_id=ra.tenant_id AND a.id=ra.authorization_id
  JOIN applications p ON p.tenant_id=a.tenant_id AND p.id=a.application_id
  WHERE a.status='active'
)`;
