import { EntityManager } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { Certifications } from '../certifications/certifications.service';
import { Workgroups } from '../workgroups/workgroups.service';

/** Use normal governance services while retaining tenant creation's atomic transaction. */
export async function populateDemoGovernance(m: EntityManager, tenant: string) {
  class DemoContext extends TenantContext {
    override async run<T>(
      _tenant: string,
      _request: string | undefined,
      work: (manager: EntityManager) => Promise<T>,
      actor = 'cli:tenant-create',
    ): Promise<T> {
      const [{ previous }] = await m.query("SELECT current_setting('app.actor',true) AS previous");
      await m.query("SELECT set_config('app.actor',$1,true)", [actor]);
      try {
        return await work(m);
      } finally {
        await m.query("SELECT set_config('app.actor',$1,true)", [previous ?? '']);
      }
    }
  }
  const context = new DemoContext(m.connection);
  const groups = new Workgroups(context);
  const reviews = new Certifications(context, m.connection);
  const [owner] = await m.query(
    'SELECT id,identity_id FROM users WHERE tenant_id=$1 AND platform_is_admin(tenant_id,id) ORDER BY created_at,id LIMIT 1',
    [tenant],
  );
  const departments = await m.query(
    `SELECT attributes->>'department' AS name,array_agg(id ORDER BY email) AS members
     FROM identities WHERE tenant_id=$1 AND attributes->>'employeeId' LIKE 'EMP%'
     GROUP BY attributes->>'department' ORDER BY name`,
    [tenant],
  );
  for (const department of departments) {
    await groups.save(tenant, owner.id, {
      name: `${department.name} access stewards`,
      description: `Demo workgroup for ${department.name} access coordination and ownership.`,
      identityIds: department.members.slice(0, 5),
    });
  }
  const assignments = await m.query(
    `SELECT a.identity_id,a.role_id FROM role_assignments a
     WHERE a.tenant_id=$1 AND a.status='active' AND a.source<>'assignment-rule'
       AND a.identity_id<>$2 AND EXISTS (
         SELECT 1 FROM role_authorizations ra JOIN authorizations e ON e.tenant_id=ra.tenant_id AND e.id=ra.authorization_id
         JOIN applications p ON p.tenant_id=e.tenant_id AND p.id=e.application_id
         WHERE ra.tenant_id=a.tenant_id AND ra.role_id=a.role_id AND p.connector_type<>'platform')
     ORDER BY a.identity_id,a.role_id`,
    [tenant, owner.identity_id],
  );
  const identities = [...new Set<string>(assignments.map((a: any) => a.identity_id))];
  const roleIds = [...new Set<string>(assignments.map((a: any) => a.role_id))];
  if (identities.length < 24) throw new Error('Demo reviews require 24 assigned employees');
  const names = [
    'Upcoming quarterly access review',
    'Project access recertification',
    'Completed business access review',
  ];
  for (let index = 0; index < names.length; index++) {
    const campaign = await reviews.create(tenant, owner.id, {
      name: names[index],
      reviewerMode: 'manager',
      membershipType: 'role',
      identityIds: identities.slice(index * 8, (index + 1) * 8),
      roleIds,
      dueAt: new Date(Date.now() + (index === 1 ? 7 : 30) * 86400000).toISOString(),
    });
    if (index === 0) continue;
    await reviews.launch(tenant, owner.id, campaign.id);
    const items = await m.query(
      'SELECT id,version FROM certification_items WHERE tenant_id=$1 AND campaign_id=$2 ORDER BY id',
      [tenant, campaign.id],
    );
    for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
      const item = items[itemIndex];
      await reviews.reassign(tenant, owner.id, campaign.id, item.id, {
        reviewerIdentityId: owner.identity_id,
        comment: 'Demo scenario: the access governance lead performs this independent review.',
        version: item.version,
      });
      if (index === 2 || itemIndex < 2) {
        const [current] = await m.query(
          'SELECT version FROM certification_items WHERE tenant_id=$1 AND id=$2',
          [tenant, item.id],
        );
        await reviews.decide(tenant, owner.id, campaign.id, item.id, {
          decision: 'keep',
          comment: 'Confirmed that this access is still required for current responsibilities.',
          version: current.version,
        });
      }
    }
    if (index === 2)
      await reviews.close(
        tenant,
        owner.id,
        campaign.id,
        'All sampled access reviewed and retained.',
      );
  }
  // Keep examples in-app, consistent with demo access requests; never send seed notifications.
  await m.query(
    "UPDATE access_notifications SET email_status='failed' WHERE tenant_id=$1 AND email_status='pending'",
    [tenant],
  );
  return { workgroups: departments.length, accessReviews: names.length };
}
