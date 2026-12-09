// Match provisioning's valid assignment, identity eligibility and account-type rules.
// Aggregate in PostgreSQL; never transfer the tenant's access graph to the worker.
export const governanceMetricsSql = `WITH RECURSIVE
role_tree(identity_id, role_id) AS (
  SELECT ra.identity_id, ra.role_id FROM role_assignments ra
  JOIN identities i ON i.tenant_id=ra.tenant_id AND i.id=ra.identity_id
  WHERE ra.tenant_id=$1 AND ra.status='active' AND ra.valid_from<=now()
    AND (ra.valid_until IS NULL OR ra.valid_until>now())
    AND role_accepts_identity_type($1,ra.role_id,i.kind)
  UNION SELECT tree.identity_id, ri.included_role_id FROM role_tree tree
    JOIN role_inclusions ri ON ri.tenant_id=$1 AND ri.role_id=tree.role_id
), role_targets AS MATERIALIZED (
  SELECT DISTINCT tree.identity_id, a.id AS authorization_id,
    COALESCE(ra.account_type,a.provisioning_account_type,app.provisioning_policy->>'defaultAccountType') AS account_type
  FROM role_tree tree JOIN role_authorizations ra ON ra.tenant_id=$1 AND ra.role_id=tree.role_id
  JOIN authorizations a ON a.tenant_id=$1 AND a.id=ra.authorization_id AND a.status='active'
  JOIN applications app ON app.tenant_id=$1 AND app.id=a.application_id
), direct_targets AS MATERIALIZED (
  SELECT DISTINCT aa.identity_id, a.id AS authorization_id,
    COALESCE(a.provisioning_account_type,app.provisioning_policy->>'defaultAccountType') AS account_type
  FROM authorization_assignments aa JOIN authorizations a ON a.tenant_id=$1 AND a.id=aa.authorization_id AND a.status='active'
  JOIN applications app ON app.tenant_id=$1 AND app.id=a.application_id
  WHERE aa.tenant_id=$1 AND aa.status='active' AND aa.valid_from<=now() AND (aa.valid_until IS NULL OR aa.valid_until>now())
), desired AS MATERIALIZED (
  SELECT identity_id,authorization_id,account_type FROM role_targets
  UNION SELECT identity_id,authorization_id,account_type FROM direct_targets
), observed AS MATERIALIZED (
  SELECT DISTINCT ac.id AS account_id, ac.identity_id, ac.account_type, aa.authorization_id
  FROM accounts ac JOIN account_authorizations aa ON aa.tenant_id=ac.tenant_id AND aa.account_id=ac.id
  WHERE ac.tenant_id=$1 AND ac.status='active'
), classified AS (
  SELECT o.*, r.authorization_id IS NOT NULL AS via_role, d.authorization_id IS NOT NULL AS via_direct
  FROM observed o LEFT JOIN role_targets r ON r.identity_id=o.identity_id AND r.authorization_id=o.authorization_id AND r.account_type=o.account_type
  LEFT JOIN direct_targets d ON d.identity_id=o.identity_id AND d.authorization_id=o.authorization_id AND d.account_type=o.account_type
)
SELECT
  (SELECT count(*)::int FROM accounts WHERE tenant_id=$1 AND status<>'deleted' AND identity_id IS NULL) AS "uncorrelatedAccounts",
  (SELECT count(*)::int FROM accounts WHERE tenant_id=$1 AND status<>'deleted') AS "totalAccounts",
  count(*)::int AS "observedMemberships",
  count(*) FILTER(WHERE via_role)::int AS "roleExplained",
  count(*) FILTER(WHERE NOT via_role AND via_direct)::int AS "directOnly",
  count(*) FILTER(WHERE NOT via_role AND NOT via_direct AND identity_id IS NOT NULL)::int AS "unexplained",
  count(*) FILTER(WHERE identity_id IS NULL)::int AS "uncorrelatedMemberships",
  (SELECT count(*)::int FROM desired) AS "desiredTargets",
  (SELECT count(*)::int FROM desired d WHERE EXISTS(
    SELECT 1 FROM observed o WHERE o.identity_id=d.identity_id AND o.authorization_id=d.authorization_id AND o.account_type=d.account_type
  )) AS "desiredObserved",
  (SELECT count(*)::int FROM role_targets) AS "roleDesired",
  (SELECT count(*)::int FROM role_targets r WHERE NOT EXISTS(
    SELECT 1 FROM observed o WHERE o.identity_id=r.identity_id AND o.authorization_id=r.authorization_id AND o.account_type=r.account_type
  )) AS "roleDesiredNotObserved"
FROM classified`;
