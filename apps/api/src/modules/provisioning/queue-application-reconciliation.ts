import type { EntityManager } from 'typeorm';
import type { ProvisioningOrigin } from './provisioning-origin';

/** Let PostgreSQL expand affected subjects and policy pairs without loading a catalog in memory. */
export async function queueApplicationReconciliation(
  m: EntityManager,
  tenant: string,
  applicationId: string,
  origin: ProvisioningOrigin,
  entitlementId?: string,
) {
  await m.query(
    `WITH RECURSIVE assigned_access(identity_id,role_id) AS (
    SELECT identity_id,role_id FROM role_assignments WHERE tenant_id=$1 AND status='active' AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now())
    UNION SELECT aa.identity_id,ri.included_role_id FROM assigned_access aa JOIN role_inclusions ri ON ri.tenant_id=$1 AND ri.role_id=aa.role_id
  ), affected AS (
    SELECT identity_id FROM accounts WHERE tenant_id=$1 AND application_id=$2 AND identity_id IS NOT NULL
    UNION SELECT aa.identity_id FROM authorization_assignments aa JOIN authorizations a ON a.tenant_id=aa.tenant_id AND a.id=aa.authorization_id
      WHERE aa.tenant_id=$1 AND a.application_id=$2 AND ($4::uuid IS NULL OR a.id=$4) AND aa.status='active' AND aa.valid_from<=now() AND (aa.valid_until IS NULL OR aa.valid_until>now())
    UNION SELECT aa.identity_id FROM assigned_access aa JOIN role_authorizations ra ON ra.tenant_id=$1 AND ra.role_id=aa.role_id
      JOIN authorizations a ON a.tenant_id=ra.tenant_id AND a.id=ra.authorization_id WHERE a.application_id=$2 AND ($4::uuid IS NULL OR a.id=$4)
  ) INSERT INTO provisioning_operations(tenant_id,application_id,identity_id,action,origin,payload)
  SELECT $1,a.id,i.id,'reconcile',$3::jsonb,jsonb_build_object('accountType',p.policy->>'accountType')
  FROM applications a CROSS JOIN LATERAL jsonb_array_elements(a.provisioning_policy->'accountPolicies') p(policy)
  JOIN identities i ON i.tenant_id=a.tenant_id
  JOIN affected s ON s.identity_id=i.id
  WHERE a.tenant_id=$1 AND a.id=$2 AND a.status='active' AND a.connector_type IS NOT NULL AND p.policy->>'enabled'='true'`,
    [tenant, applicationId, JSON.stringify(origin), entitlementId ?? null],
  );
}
