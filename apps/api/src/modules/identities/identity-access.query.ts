import { accessCalculationCtes } from '../provisioning/access-calculation';

export const identityAccessQuery = `WITH RECURSIVE ${accessCalculationCtes},
role_access AS (
  SELECT DISTINCT assignment_id,authorization_id FROM contributing_grants WHERE assignment_type='role'
), direct AS (
  SELECT DISTINCT authorization_id FROM contributing_grants WHERE assignment_type='authorization'
), desired AS (
  SELECT DISTINCT authorization_id FROM contributing_grants
), observed AS (
  SELECT aa.authorization_id, count(*)::int AS memberships,
    count(*) FILTER (WHERE ac.status='active')::int AS active,
    max(account_last_observed(aa.tenant_id,aa.account_id,aa.observed_at)) AS observed_at,
    jsonb_agg(jsonb_build_object('username', ac.username, 'status', ac.status,
      'observedAt', account_last_observed(aa.tenant_id,aa.account_id,aa.observed_at), 'source', aa.source) ORDER BY ac.username, ac.id) AS accounts
  FROM account_authorizations aa JOIN accounts ac ON ac.tenant_id=$1 AND ac.id=aa.account_id
  WHERE aa.tenant_id=$1 AND ac.identity_id=$2 GROUP BY aa.authorization_id
), reason_rows AS (
  SELECT DISTINCT g.authorization_id, s.id, 'role'::text AS type, s.role_id,
    s.name, s.source, s.reason, s.valid_from, s.valid_until
  FROM contributing_grants g JOIN assignments s ON s.id=g.assignment_id
  WHERE g.assignment_type='role'
  UNION ALL
  SELECT DISTINCT g.authorization_id, a.id, 'authorization'::text, NULL::uuid,
    'Direct assignment'::text, a.source, a.reason, a.valid_from, a.valid_until
  FROM contributing_grants g JOIN authorization_assignments a
    ON a.tenant_id=$1 AND a.id=g.assignment_id
  WHERE g.assignment_type='authorization'
), access_rows AS (
  SELECT a.id, a.name, a.status AS "authorizationStatus", a.privileged,
    app.name AS application, app.id AS "applicationId",
    d.authorization_id IS NOT NULL AND a.status='active' AS desired,
    EXISTS(SELECT 1 FROM direct di WHERE di.authorization_id=a.id) AND a.status='active' AS direct,
    coalesce(o.active,0) AS active, coalesce(o.memberships,0) AS memberships,
    o.observed_at AS "observedAt", coalesce(o.accounts,'[]'::jsonb) AS accounts,
    CASE WHEN d.authorization_id IS NULL OR a.status<>'active' THEN 'unassigned'
      WHEN coalesce(o.active,0)>0 THEN 'observed'
      WHEN coalesce(o.memberships,0)>0 THEN 'inactive' ELSE 'missing' END AS state,
    coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'type', r.type,
      'roleId', r.role_id, 'name', r.name, 'source', r.source, 'reason', r.reason,
      'validFrom', r.valid_from, 'validUntil', r.valid_until) ORDER BY r.type,r.name,r.id)
      FROM reason_rows r WHERE r.authorization_id=a.id),'[]'::jsonb) AS reasons,
    coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.role_id, 'name', s.name,
      'source', s.source) ORDER BY s.name, s.id)
      FROM role_access ra JOIN assignments s ON s.id=ra.assignment_id
      WHERE ra.authorization_id=a.id),'[]'::jsonb) AS roles
  FROM (SELECT authorization_id FROM desired UNION SELECT authorization_id FROM observed) ids
  JOIN authorizations a ON a.tenant_id=$1 AND a.id=ids.authorization_id
  JOIN applications app ON app.tenant_id=$1 AND app.id=a.application_id
  LEFT JOIN desired d ON d.authorization_id=a.id LEFT JOIN observed o ON o.authorization_id=a.id
), role_rows AS (
  SELECT s.id, s.role_id AS "roleId", s.name, s.source, s.reason,
    (SELECT item.request_id FROM request_item_role_assignments ri
      JOIN access_request_items item ON item.tenant_id=ri.tenant_id AND item.id=ri.item_id
      WHERE ri.tenant_id=$1 AND ri.assignment_id=s.id AND item.action='grant'
      ORDER BY item.created_at DESC, item.id LIMIT 1) AS "requestId",
    s.valid_from AS "validFrom", s.valid_until AS "validUntil", s.effective,
    CASE WHEN s.effective THEN NULL ELSE 'identity_type_ineligible' END AS "ineffectiveReason",
    count(ra.authorization_id)::int AS total,
    count(ra.authorization_id) FILTER (WHERE coalesce(o.active,0)>0)::int AS observed
  FROM assignments s LEFT JOIN role_access ra ON ra.assignment_id=s.id
  LEFT JOIN observed o ON o.authorization_id=ra.authorization_id
  GROUP BY s.id, s.role_id, s.name, s.source, s.reason, s.valid_from, s.valid_until, s.effective
), filtered AS (
  SELECT id, name, to_jsonb(a) AS row FROM access_rows a WHERE $3='access'
    AND ($4='' OR a.name ILIKE $5 ESCAPE '!' OR a.application ILIKE $5 ESCAPE '!')
    AND ($9::uuid IS NULL OR EXISTS(SELECT 1 FROM role_access ra JOIN assignments s ON s.id=ra.assignment_id WHERE ra.authorization_id=a.id AND s.role_id=$9))
    AND ($6='all' OR a.state=$6 OR ($6='attention' AND a.state<>'observed') OR ($6='desired' AND a.desired) OR ($6='gap' AND a.state IN ('missing','inactive')))
  UNION ALL
  SELECT id, name, to_jsonb(r) AS row FROM role_rows r WHERE $3='roles'
    AND ($4='' OR r.name ILIKE $5 ESCAPE '!')
    AND ($6='all' OR ($6='attention' AND (NOT r.effective OR r.observed<r.total)))
), page AS (SELECT * FROM filtered ORDER BY lower(name), id LIMIT $7 OFFSET $8)
SELECT jsonb_build_object(
  'desired', (SELECT count(*) FROM access_rows WHERE desired),
  'observed', (SELECT count(*) FROM access_rows WHERE state='observed'),
  'missing', (SELECT count(*) FROM access_rows WHERE state IN ('missing','inactive')),
  'unassigned', (SELECT count(*) FROM access_rows WHERE state='unassigned'),
  'roles', (SELECT count(*) FROM role_rows)
) AS summary,
(SELECT count(*)::int FROM filtered) AS total,
coalesce((SELECT jsonb_agg(row || jsonb_build_object('provisioning', (
  SELECT jsonb_build_object('action',p.action,'status',p.status,'fulfillment',p.fulfillment,
    'createdAt',p.created_at,'error',p.error)
  FROM provisioning_operations p WHERE p.tenant_id=$1 AND p.identity_id=$2
    AND p.application_id=(page.row->>'applicationId')::uuid
  ORDER BY p.created_at DESC,p.id DESC LIMIT 1
)) ORDER BY lower(name),id) FROM page),'[]'::jsonb) AS items`;
