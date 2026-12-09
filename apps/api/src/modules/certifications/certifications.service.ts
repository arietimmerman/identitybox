import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { lockGovernance } from '../../platform/database/governance-lock';
import { TenantContext } from '../../platform/database/tenant-context';
import { queueAccessFulfillment, revokeAssignments } from '../provisioning/access-fulfillment';
import {
  CampaignBody,
  CertificationDecisionBody,
  ReassignBody,
  ReviewerTargetBody,
} from './certifications.dto';
import {
  Campaign,
  Entitlement,
  Item,
  assignmentField,
  assignmentTable,
  certificationCsvCell,
} from './certifications.policy';

import {
  assignedReviewerSql,
  availableReviewerSql,
  eligibleReviewerSql,
  visibleReviewerSql,
} from './certification-reviewers';

// Shared by list and detail responses; personal views only include the caller's assignments.
// Keep the preview bounded even when a campaign has many independent reviewers.
const reviewerSummaryColumns = `
  (SELECT count(DISTINCT COALESCE(i.reviewer_identity_id,i.reviewer_workgroup_id))::int FROM certification_items i
    WHERE i.tenant_id=c.tenant_id AND i.campaign_id=c.id AND ($2 OR ${visibleReviewerSql(3)})) AS reviewer_count,
  ARRAY(SELECT COALESCE(r.display_name,w.name) FROM certification_items i
    LEFT JOIN identities r ON r.tenant_id=i.tenant_id AND r.id=i.reviewer_identity_id
    LEFT JOIN workgroups w ON w.tenant_id=i.tenant_id AND w.id=i.reviewer_workgroup_id
    WHERE i.tenant_id=c.tenant_id AND i.campaign_id=c.id AND ($2 OR ${visibleReviewerSql(3)})
      AND COALESCE(r.display_name,w.name) IS NOT NULL
    GROUP BY COALESCE(i.reviewer_identity_id,i.reviewer_workgroup_id),COALESCE(r.display_name,w.name)
    ORDER BY COALESCE(r.display_name,w.name) LIMIT 3) AS reviewer_names,
  (SELECT count(*)::int FROM certification_items i
    WHERE i.tenant_id=c.tenant_id AND i.campaign_id=c.id AND i.decision IS NULL AND $2
    AND NOT ${availableReviewerSql}) AS needs_reviewer`;

// The current reviewer identity is parameter $4 in both item queries.
const reviewItemColumns = `i.*,CASE WHEN i.target_role_id IS NOT NULL THEN 'role' ELSE 'authorization' END AS target_type,coalesce(i.target_role_id,i.target_authorization_id) AS target_id,r.display_name AS reviewer_name,r.status AS reviewer_status,w.name AS reviewer_workgroup_name,
      ${availableReviewerSql} AS reviewer_available, ${assignedReviewerSql(4)} AS can_decide,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.id,'applicationId',p.application_id,'fulfillment',p.fulfillment,'error',p.error,
        'verifiedAt',p.verified_at,'attestedAt',p.attested_at,'attestedBy',p.attested_by,'attestation',p.attestation,'expectations',p.payload->'expectations'))
        FROM provisioning_operations p WHERE p.tenant_id=i.tenant_id AND p.certification_item_id=i.id),'[]'::jsonb) AS operations`;

const reviewFilterSql = (status: number, search: number) => `
  ($${status}='all' OR ($${status}='pending' AND i.decision IS NULL)
    OR ($${status}='needs-reviewer' AND i.decision IS NULL AND NOT ${availableReviewerSql})
    OR i.decision=$${status})
  AND ($${search}='' OR strpos(lower(concat_ws(' ',i.snapshot->>'identityName',
    i.snapshot->>'targetName',r.display_name,w.name)),lower($${search}))>0)`;

@Injectable()
export class Certifications {
  constructor(
    private readonly context: TenantContext,
    private readonly source: DataSource,
  ) {}
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  private async actor(m: EntityManager, tenant: string, actor: string) {
    const [user] = await m.query(
      'SELECT platform_is_admin(tenant_id,id) AS is_admin FROM users WHERE tenant_id=$1 AND id=$2',
      [tenant, actor],
    );
    if (!user) throw new ForbiddenException('User not found');
    const identities = await m.query(
      `SELECT i.id FROM identities i JOIN users u ON u.tenant_id=i.tenant_id AND u.identity_id=i.id
      WHERE u.tenant_id=$1 AND u.id=$2 AND i.status='active'`,
      [tenant, actor],
    );
    return {
      admin: user.is_admin as boolean,
      identityId: identities.length === 1 ? (identities[0].id as string) : null,
    };
  }
  private async admin(m: EntityManager, tenant: string, actor: string) {
    if (!(await this.actor(m, tenant, actor)).admin)
      throw new ForbiddenException('Only tenant administrators can manage campaigns');
  }
  private async campaign(
    m: EntityManager,
    tenant: string,
    id: string,
    lock = false,
  ): Promise<Campaign> {
    const [campaign] = await m.query(
      `SELECT * FROM certification_campaigns WHERE tenant_id=$1 AND id=$2 ${lock ? 'FOR UPDATE' : ''}`,
      [tenant, id],
    );
    if (!campaign) throw new NotFoundException('Campaign not found');
    return campaign;
  }
  private async entitlements(
    m: EntityManager,
    tenant: string,
    type: string,
    id: string,
  ): Promise<Entitlement[]> {
    return m.query(
      `WITH RECURSIVE roles_in_scope(id) AS (SELECT $2::uuid WHERE $3='role' UNION
      SELECT r.included_role_id FROM role_inclusions r JOIN roles_in_scope s ON s.id=r.role_id WHERE r.tenant_id=$1)
      SELECT DISTINCT a.id,a.application_id,a.name,a.privileged,p.name AS application_name FROM authorizations a
      JOIN applications p ON p.tenant_id=a.tenant_id AND p.id=a.application_id
      WHERE a.tenant_id=$1 AND (($3='authorization' AND a.id=$2) OR EXISTS(
        SELECT 1 FROM role_authorizations ra JOIN roles_in_scope s ON s.id=ra.role_id WHERE ra.tenant_id=a.tenant_id AND ra.authorization_id=a.id)) ORDER BY a.id`,
      [tenant, id, type],
    );
  }
  private async notify(
    m: EntityManager,
    tenant: string,
    itemId: string,
    reviewer: string | null,
    campaign: Campaign,
    reminder = false,
  ) {
    await m.query(
      `INSERT INTO access_notifications(tenant_id,certification_item_id,identity_id,subject,message)
      SELECT $1,$2,r.id,$4,$5 FROM certification_items i JOIN identities r ON r.tenant_id=i.tenant_id
        WHERE i.tenant_id=$1 AND i.id=$2 AND r.id<>i.identity_id AND ${eligibleReviewerSql('r')}
        AND (r.id=COALESCE(i.reviewer_identity_id,$3::uuid) OR EXISTS(
          SELECT 1 FROM workgroup_members wm WHERE wm.tenant_id=i.tenant_id
            AND wm.workgroup_id=i.reviewer_workgroup_id AND wm.identity_id=r.id))`,
      [
        tenant,
        itemId,
        reviewer,
        `${reminder ? 'Reminder: ' : ''}Access review: ${campaign.name}`,
        `Review assigned access in My work → Access reviews. Deadline: ${new Date(campaign.due_at).toISOString()}. Campaign ${campaign.id}. Overdue access is never automatically approved or removed.`,
      ],
    );
  }
  options(tenant: string, actor: string) {
    return this.run(tenant, actor, async (m) => {
      await this.admin(m, tenant, actor);
      return {
        applications: await m.query(
          'SELECT id,name FROM applications WHERE tenant_id=$1 ORDER BY name,id',
          [tenant],
        ),
        identityTypes: await m.query(
          'SELECT key,display_name FROM identity_types WHERE tenant_id=$1 ORDER BY display_name',
          [tenant],
        ),
      };
    });
  }
  targets(
    tenant: string,
    actor: string,
    kind: string,
    applicationId: string | undefined,
    search: string,
    offset: number,
  ) {
    return this.run(tenant, actor, async (m) => {
      await this.admin(m, tenant, actor);
      if (!['role', 'authorization'].includes(kind))
        throw new BadRequestException('Invalid membership type');
      const rows = await m.query(
        `WITH RECURSIVE relevant_roles(id) AS (
        SELECT role_id FROM role_authorizations WHERE tenant_id=$1 AND authorization_id IN
          (SELECT id FROM authorizations WHERE tenant_id=$1 AND application_id=$2)
        UNION SELECT r.role_id FROM role_inclusions r JOIN relevant_roles s ON s.id=r.included_role_id WHERE r.tenant_id=$1
      ), targets AS (
        SELECT id,name FROM roles WHERE tenant_id=$1 AND $3='role' AND ($2::uuid IS NULL OR id IN (SELECT id FROM relevant_roles))
        UNION ALL SELECT id,name FROM authorizations WHERE tenant_id=$1 AND $3='authorization' AND ($2::uuid IS NULL OR application_id=$2)
      ) SELECT id,name FROM targets WHERE name ILIKE $4 ORDER BY name,id LIMIT 51 OFFSET $5`,
        [tenant, applicationId || null, kind, `%${search.slice(0, 200)}%`, offset],
      );
      return { items: rows.slice(0, 50), hasMore: rows.length > 50, offset };
    });
  }
  create(tenant: string, actor: string, body: CampaignBody) {
    return this.run(tenant, actor, async (m) => {
      await this.admin(m, tenant, actor);
      if (
        !body.name.trim() ||
        !Number.isFinite(Date.parse(body.dueAt)) ||
        Date.parse(body.dueAt) <= Date.now()
      )
        throw new BadRequestException('Provide a name and a future deadline');
      const [app] = await m.query('SELECT id FROM applications WHERE tenant_id=$1 AND id=$2', [
        tenant,
        body.applicationId,
      ]);
      const [type] = await m.query('SELECT key FROM identity_types WHERE tenant_id=$1 AND key=$2', [
        tenant,
        body.identityType,
      ]);
      if ((body.applicationId && !app) || (body.identityType && !type))
        throw new BadRequestException('Application or identity type not found');
      if (body.reviewerMode === 'application-owner' && !body.applicationId)
        throw new BadRequestException('Select an application for application-owner reviews');
      if (
        (body.membershipType === 'role' && body.authorizationIds?.length) ||
        (body.membershipType === 'authorization' && body.roleIds?.length)
      )
        throw new BadRequestException('Selected targets must match the membership type');
      for (const [table, ids] of [
        ['identities', body.identityIds],
        ['roles', body.roleIds],
        ['authorizations', body.authorizationIds],
      ] as const) {
        if (!ids?.length) continue;
        const rows = await m.query(
          `SELECT id FROM ${table} WHERE tenant_id=$1 AND id=ANY($2::uuid[])`,
          [tenant, ids],
        );
        if (rows.length !== ids.length)
          throw new BadRequestException('A selected scope item was not found in this tenant');
      }
      const [campaign] = await m.query(
        `INSERT INTO certification_campaigns(tenant_id,name,application_id,identity_type,reviewer_mode,due_at,created_by,membership_type,identity_ids,role_ids,authorization_ids)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [
          tenant,
          body.name.trim(),
          body.applicationId || null,
          body.identityType || null,
          body.reviewerMode,
          body.dueAt,
          actor,
          body.membershipType ?? 'all',
          body.identityIds ?? [],
          body.roleIds ?? [],
          body.authorizationIds ?? [],
        ],
      );
      return campaign;
    });
  }
  launch(tenant: string, actor: string, id: string) {
    return this.run(tenant, actor, async (m) => {
      await lockGovernance(m, tenant, 'shared');
      await this.admin(m, tenant, actor);
      const campaign = await this.campaign(m, tenant, id, true);
      if (campaign.status !== 'draft')
        throw new ConflictException('Only a draft campaign can be launched');
      if (new Date(campaign.due_at).getTime() <= Date.now())
        throw new ConflictException(
          'The deadline has passed; create a campaign with a future deadline',
        );
      // Keep launch snapshots coherent with role composition and assignment edits.
      const rows = await m.query(
        `WITH RECURSIVE relevant_roles(id) AS (
        SELECT role_id FROM role_authorizations WHERE tenant_id=$1 AND authorization_id IN (SELECT id FROM authorizations WHERE tenant_id=$1 AND application_id=$2)
        UNION SELECT r.role_id FROM role_inclusions r JOIN relevant_roles s ON s.id=r.included_role_id WHERE r.tenant_id=$1
      ), assignments AS (
        SELECT a.*,a.role_id AS target_id,'role' AS target_type,r.name AS target_name FROM role_assignments a JOIN roles r ON r.tenant_id=a.tenant_id AND r.id=a.role_id
          WHERE a.tenant_id=$1 AND ($2::uuid IS NULL OR a.role_id IN (SELECT id FROM relevant_roles))
            AND $4 IN ('all','role') AND ((cardinality($6::uuid[])=0 AND cardinality($7::uuid[])=0) OR a.role_id=ANY($6::uuid[]))
        UNION ALL
        SELECT a.*,a.authorization_id AS target_id,'authorization' AS target_type,r.name AS target_name FROM authorization_assignments a JOIN authorizations r ON r.tenant_id=a.tenant_id AND r.id=a.authorization_id
          WHERE a.tenant_id=$1 AND ($2::uuid IS NULL OR r.application_id=$2)
            AND $4 IN ('all','authorization') AND ((cardinality($6::uuid[])=0 AND cardinality($7::uuid[])=0) OR a.authorization_id=ANY($7::uuid[]))
      ) SELECT a.*,i.display_name AS identity_name,i.kind AS identity_type,i.manager_id,i.owner_identity_id,i.owner_workgroup_id FROM assignments a JOIN identities i ON i.tenant_id=a.tenant_id AND i.id=a.identity_id
        WHERE a.tenant_id=$1 AND ($3::text IS NULL OR i.kind=$3) AND (cardinality($5::uuid[])=0 OR i.id=ANY($5::uuid[])) AND a.status='active' AND a.source<>'assignment-rule' AND a.valid_from<=now() AND (a.valid_until IS NULL OR a.valid_until>now())
        ORDER BY a.id LIMIT 2001`,
        [
          tenant,
          campaign.application_id,
          campaign.identity_type,
          campaign.membership_type,
          campaign.identity_ids,
          campaign.role_ids,
          campaign.authorization_ids,
        ],
      );
      if (!rows.length)
        throw new BadRequestException('No active direct assignments match this scope');
      if (rows.length > 2000)
        throw new BadRequestException(
          'Campaign exceeds 2,000 assignments; narrow the identity or membership scope',
        );
      const [app] = await m.query(
        'SELECT owner_identity_id FROM applications WHERE tenant_id=$1 AND id=$2',
        [tenant, campaign.application_id],
      );
      for (const row of rows) {
        const entitlements = await this.entitlements(m, tenant, row.target_type, row.target_id);
        let reviewer: string | null =
          campaign.reviewer_mode === 'identity-owner'
            ? row.owner_identity_id
            : campaign.reviewer_mode === 'manager'
              ? row.manager_id
              : app?.owner_identity_id;
        if (!reviewer && campaign.reviewer_mode === 'identity-owner' && row.owner_workgroup_id) {
          const candidates = await m.query(
            "SELECT i.id FROM workgroup_members w JOIN identities i ON i.tenant_id=w.tenant_id AND i.id=w.identity_id WHERE w.tenant_id=$1 AND w.workgroup_id=$2 AND i.status='active' AND i.id<>$3 ORDER BY i.id LIMIT 2",
            [tenant, row.owner_workgroup_id, row.identity_id],
          );
          if (candidates.length === 1) reviewer = candidates[0].id;
        }
        let reason: string | null = null;
        if (!reviewer)
          reason = 'No accountable reviewer is configured. Assign an independent reviewer.';
        else if (reviewer === row.identity_id) {
          reviewer = null;
          reason = 'Self-review is prohibited. Assign an independent reviewer.';
        } else {
          const [active] = await m.query(
            "SELECT id FROM identities WHERE tenant_id=$1 AND id=$2 AND status='active'",
            [tenant, reviewer],
          );
          if (!active) {
            reviewer = null;
            reason = 'The configured reviewer is inactive. Assign an independent reviewer.';
          }
        }
        const observations = await m.query(
          `SELECT a.id AS account_id,a.username,a.application_id,account_last_observed(a.tenant_id,a.id,a.last_observed_at) AS last_observed_at,
          COALESCE((SELECT jsonb_agg(jsonb_build_object('id',aa.authorization_id,'observedAt',account_last_observed(aa.tenant_id,aa.account_id,aa.observed_at))) FROM account_authorizations aa
            WHERE aa.tenant_id=a.tenant_id AND aa.account_id=a.id AND aa.authorization_id=ANY($3::uuid[])),'[]'::jsonb) AS entitlements
          FROM accounts a WHERE a.tenant_id=$1 AND a.identity_id=$2 AND a.application_id=ANY($4::uuid[]) ORDER BY a.id`,
          [
            tenant,
            row.identity_id,
            entitlements.map((e) => e.id),
            [...new Set(entitlements.map((e) => e.application_id))],
          ],
        );
        const snapshot = {
          identityName: row.identity_name,
          identityType: row.identity_type,
          ownerIdentityId: row.owner_identity_id,
          ownerWorkgroupId: row.owner_workgroup_id,
          targetName: row.target_name,
          assignmentVersion: row.version,
          source: row.source,
          reason: row.reason,
          validFrom: row.valid_from,
          validUntil: row.valid_until,
          entitlements,
          observations,
          originalReviewerId: reviewer,
        };
        const [item] = await m.query(
          `INSERT INTO certification_items(tenant_id,campaign_id,identity_id,assignment_id,target_role_id,target_authorization_id,snapshot,reviewer_identity_id,resolution_reason)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [
            tenant,
            id,
            row.identity_id,
            row.id,
            row.target_type === 'role' ? row.target_id : null,
            row.target_type === 'authorization' ? row.target_id : null,
            JSON.stringify(snapshot),
            reviewer,
            reason,
          ],
        );
        if (reviewer) await this.notify(m, tenant, item.id, reviewer, campaign);
      }
      await m.query(
        "UPDATE certification_campaigns SET status='active',launched_at=now() WHERE tenant_id=$1 AND id=$2",
        [tenant, id],
      );
      return { id, count: rows.length };
    });
  }
  list(
    tenant: string,
    actor: string,
    offset = 0,
    personalOnly = false,
    status = 'all',
    search = '',
  ) {
    if (!['all', 'active', 'draft', 'closed', 'overdue', 'needs-reviewer'].includes(status))
      throw new BadRequestException('Invalid campaign status filter');
    if (search.length > 200) throw new BadRequestException('Search is limited to 200 characters');
    return this.run(tenant, actor, async (m) => {
      const me = await this.actor(m, tenant, actor);
      me.admin = me.admin && !personalOnly;
      const statement = `WITH campaigns AS (SELECT c.*,p.name AS application_name,
        (SELECT count(*)::int FROM certification_items i WHERE i.tenant_id=c.tenant_id AND i.campaign_id=c.id AND ($2 OR ${visibleReviewerSql(3)})) AS total,
        (SELECT count(*)::int FROM certification_items i WHERE i.tenant_id=c.tenant_id AND i.campaign_id=c.id AND i.decision IS NULL AND ($2 OR ${visibleReviewerSql(3)})) AS pending,
        ${reviewerSummaryColumns}
        FROM certification_campaigns c LEFT JOIN applications p ON p.tenant_id=c.tenant_id AND p.id=c.application_id
        WHERE c.tenant_id=$1 AND ($2 OR EXISTS(SELECT 1 FROM certification_items i WHERE i.tenant_id=c.tenant_id AND i.campaign_id=c.id AND ${visibleReviewerSql(3)}))
        ) SELECT c.*,count(*) OVER()::int AS filtered_total FROM campaigns c
        WHERE ($5='all' OR c.status=$5
          OR ($5='overdue' AND c.status='active' AND c.pending>0 AND c.due_at<now())
          OR ($5='needs-reviewer' AND c.status='active' AND c.needs_reviewer>0))
        AND ($6='' OR strpos(lower(concat_ws(' ',c.name,c.application_name)),lower($6))>0
          OR EXISTS(SELECT 1 FROM certification_items i LEFT JOIN identities r ON r.tenant_id=i.tenant_id AND r.id=i.reviewer_identity_id
            LEFT JOIN workgroups w ON w.tenant_id=i.tenant_id AND w.id=i.reviewer_workgroup_id
            WHERE i.tenant_id=c.tenant_id AND i.campaign_id=c.id AND ($2 OR ${visibleReviewerSql(3)})
              AND strpos(lower(concat_ws(' ',r.display_name,w.name)),lower($6))>0))
        ORDER BY CASE WHEN c.status='active' AND c.needs_reviewer>0 THEN 0
          WHEN c.status='active' AND c.pending>0 AND c.due_at<now() THEN 1
          WHEN c.status='active' THEN 2 WHEN c.status='draft' THEN 3 ELSE 4 END,
          CASE WHEN c.status='active' THEN c.due_at END,c.created_at DESC,c.id LIMIT 51 OFFSET $4`;
      const parameters = [tenant, me.admin, me.identityId, offset, status, search.trim()];
      const rows = await m.query(statement, parameters);
      const firstPage =
        !rows.length && offset > 0
          ? await m.query(statement, [tenant, me.admin, me.identityId, 0, status, search.trim()])
          : rows;

      return {
        items: rows.slice(0, 50),
        hasMore: rows.length > 50,
        offset,
        total: firstPage[0]?.filtered_total ?? 0,
      };
    });
  }
  reviewQueue(tenant: string, actor: string, status = 'pending', search = '', offset = 0) {
    if (status !== 'pending' && status !== 'reviewed')
      throw new BadRequestException('Review status must be pending or reviewed');
    if (search.length > 200) throw new BadRequestException('Search is limited to 200 characters');
    return this.run(tenant, actor, async (m) => {
      const me = await this.actor(m, tenant, actor);
      // Personal work always uses the linked active identity, including for administrators.
      if (!me.identityId) return { items: [], total: 0, pending: 0, offset, limit: 20 };
      const state = `(($3='pending' AND c.status='active' AND i.decision IS NULL)
        OR ($3='reviewed' AND i.decision IS NOT NULL))`;
      const matches = `($2='' OR strpos(lower(concat_ws(' ', i.snapshot->>'identityName',
        i.snapshot->>'targetName', c.name)), lower($2))>0
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(i.snapshot->'entitlements') e
          WHERE strpos(lower(e->>'application_name'),lower($2))>0))`;
      const parameters = [tenant, search.trim(), status, me.identityId];
      const [counts] = await m.query(
        `SELECT count(*) FILTER(WHERE ${state} AND ${matches})::int AS total,
          count(*) FILTER(WHERE c.status='active' AND i.decision IS NULL)::int AS pending
        FROM certification_items i JOIN certification_campaigns c ON c.tenant_id=i.tenant_id AND c.id=i.campaign_id
        WHERE i.tenant_id=$1 AND ${visibleReviewerSql(4)}`,
        parameters,
      );
      const items = await m.query(
        `SELECT ${reviewItemColumns},c.name AS campaign_name,c.due_at AS due_at,c.status AS campaign_status
        FROM certification_items i JOIN certification_campaigns c ON c.tenant_id=i.tenant_id AND c.id=i.campaign_id
        LEFT JOIN identities r ON r.tenant_id=i.tenant_id AND r.id=i.reviewer_identity_id
        LEFT JOIN workgroups w ON w.tenant_id=i.tenant_id AND w.id=i.reviewer_workgroup_id
        WHERE i.tenant_id=$1 AND ${visibleReviewerSql(4)} AND ${state} AND ${matches}
        ORDER BY CASE WHEN $3='reviewed' THEN i.decided_at END DESC,
          c.due_at,c.id,i.created_at,i.id LIMIT 20 OFFSET $5`,
        [...parameters, offset],
      );
      return { items, ...counts, offset, limit: 20 };
    });
  }
  private async detailsIn(
    m: EntityManager,
    tenant: string,
    actor: string,
    id: string,
    offset: number,
    limit: number,
    personalOnly = false,
    status = 'all',
    search = '',
  ) {
    const me = await this.actor(m, tenant, actor);
    me.admin = me.admin && !personalOnly;
    const campaign = await this.campaign(m, tenant, id);
    if (!me.admin) {
      const [visible] = await m.query(
        `SELECT 1 FROM certification_items i WHERE i.tenant_id=$1 AND i.campaign_id=$2 AND ${visibleReviewerSql(3)} LIMIT 1`,
        [tenant, id, me.identityId],
      );
      if (!visible) throw new ForbiddenException('This campaign is not assigned to you');
    }
    const [reviewerSummary] = await m.query(
      `SELECT ${reviewerSummaryColumns} FROM certification_campaigns c WHERE c.tenant_id=$1 AND c.id=$4`,
      [tenant, me.admin, me.identityId, id],
    );
    const [count] = await m.query(
      `SELECT count(*)::int AS total,count(*) FILTER(WHERE i.decision IS NULL)::int AS pending,
      count(*) FILTER(WHERE i.decision='keep')::int AS kept,
      count(*) FILTER(WHERE i.decision='revoke')::int AS revoked,
      count(*) FILTER(WHERE ${reviewFilterSql(5, 6)})::int AS filtered_total
      FROM certification_items i LEFT JOIN identities r ON r.tenant_id=i.tenant_id AND r.id=i.reviewer_identity_id
      LEFT JOIN workgroups w ON w.tenant_id=i.tenant_id AND w.id=i.reviewer_workgroup_id
      WHERE i.tenant_id=$1 AND i.campaign_id=$2 AND ($3 OR ${visibleReviewerSql(4)})`,
      [tenant, id, me.admin, me.identityId, status, search.trim()],
    );
    const items = await m.query(
      `SELECT ${reviewItemColumns}
      FROM certification_items i LEFT JOIN identities r ON r.tenant_id=i.tenant_id AND r.id=i.reviewer_identity_id
      LEFT JOIN workgroups w ON w.tenant_id=i.tenant_id AND w.id=i.reviewer_workgroup_id
      WHERE i.tenant_id=$1 AND i.campaign_id=$2 AND ($3 OR ${visibleReviewerSql(4)})
        AND ${reviewFilterSql(7, 8)} ORDER BY i.created_at,i.id LIMIT $5 OFFSET $6`,
      [tenant, id, me.admin, me.identityId, limit, offset, status, search.trim()],
    );
    const [remediation] = await m.query(
      `SELECT count(*)::int AS total,count(*) FILTER(WHERE p.fulfillment='verified')::int AS verified
      FROM provisioning_operations p JOIN certification_items i ON i.tenant_id=p.tenant_id AND i.id=p.certification_item_id
      WHERE i.tenant_id=$1 AND i.campaign_id=$2 AND ($3 OR ${visibleReviewerSql(4)})`,
      [tenant, id, me.admin, me.identityId],
    );
    return { campaign: { ...campaign, ...reviewerSummary }, items, ...count, remediation, offset };
  }
  details(
    tenant: string,
    actor: string,
    id: string,
    offset = 0,
    personalOnly = false,
    status = 'all',
    search = '',
  ) {
    if (!['all', 'pending', 'needs-reviewer', 'keep', 'revoke'].includes(status))
      throw new BadRequestException('Invalid review status filter');
    if (search.length > 200) throw new BadRequestException('Search is limited to 200 characters');
    return this.run(tenant, actor, (m) =>
      this.detailsIn(m, tenant, actor, id, offset, 50, personalOnly, status, search),
    );
  }
  decide(
    tenant: string,
    actor: string,
    id: string,
    itemId: string,
    body: CertificationDecisionBody,
  ) {
    return this.run(tenant, actor, async (m) => {
      await lockGovernance(m, tenant);
      const campaign = await this.campaign(m, tenant, id, true);
      if (campaign.status !== 'active') throw new ConflictException('Campaign is not active');
      const [item]: Item[] = await m.query(
        `SELECT *,CASE WHEN target_role_id IS NOT NULL THEN 'role' ELSE 'authorization' END AS target_type,coalesce(target_role_id,target_authorization_id) AS target_id FROM certification_items WHERE tenant_id=$1 AND campaign_id=$2 AND id=$3 FOR UPDATE`,
        [tenant, id, itemId],
      );
      if (!item) throw new NotFoundException('Review item not found');
      const me = await this.actor(m, tenant, actor);
      const members =
        item.reviewer_workgroup_id && me.identityId
          ? await m.query(
              `SELECT r.id FROM workgroup_members wm JOIN identities r ON r.tenant_id=wm.tenant_id AND r.id=wm.identity_id
          WHERE wm.tenant_id=$1 AND wm.workgroup_id=$2 AND wm.identity_id=$3
            AND ${eligibleReviewerSql('r')} FOR SHARE OF wm,r`,
              [tenant, item.reviewer_workgroup_id, me.identityId],
            )
          : [];
      if (
        !me.identityId ||
        (me.identityId !== item.reviewer_identity_id && !members.length) ||
        me.identityId === item.identity_id
      )
        throw new ForbiddenException('Only the assigned independent reviewer can decide');
      if (item.decision || item.version !== body.version)
        throw new ConflictException('Review changed; reload before deciding');
      const [assignment] = await m.query(
        `SELECT * FROM ${assignmentTable(item.target_type)} WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenant, item.assignment_id],
      );
      if (
        !assignment ||
        assignment.identity_id !== item.identity_id ||
        assignment[assignmentField(item.target_type)] !== item.target_id ||
        assignment.version !== item.snapshot.assignmentVersion ||
        assignment.status !== 'active' ||
        assignment.source === 'assignment-rule' ||
        (assignment.valid_until && new Date(assignment.valid_until).getTime() <= Date.now())
      ) {
        throw new ConflictException(
          'Assignment changed or expired since launch. Leave this item unresolved and review current access in a new campaign.',
        );
      }
      const entitlements = await this.entitlements(m, tenant, item.target_type, item.target_id);
      if (
        JSON.stringify(entitlements.map((e) => e.id)) !==
        JSON.stringify(item.snapshot.entitlements.map((e: Entitlement) => e.id))
      )
        throw new ConflictException(
          'Role contents changed since launch. Review current access in a new campaign.',
        );
      if (body.decision === 'revoke') {
        await revokeAssignments(
          m,
          tenant,
          {
            targetType: item.target_type,
            targetId: item.target_id,
            identityId: item.identity_id,
            assignmentIds: [item.assignment_id],
          },
          `Certification ${id}, item ${item.id}`,
        );
        await queueAccessFulfillment(m, tenant, item.identity_id, entitlements, {
          certificationItemId: item.id,
          action: 'remove',
        });
      }
      await m.query(
        `UPDATE certification_items SET decision=$4,comment=$5,decided_at=now(),decided_by=$6,decision_reviewer_id=$7,
        decision_reviewer_name=(SELECT display_name FROM identities WHERE tenant_id=$1 AND id=$7),
        decision_workgroup_name=(SELECT name FROM workgroups WHERE tenant_id=$1 AND id=reviewer_workgroup_id)
        WHERE tenant_id=$1 AND campaign_id=$2 AND id=$3`,
        [tenant, id, itemId, body.decision, body.comment?.trim() || null, actor, me.identityId],
      );
      return { decision: body.decision };
    });
  }
  private async reassignmentTarget(
    m: EntityManager,
    tenant: string,
    item: Item,
    body: ReviewerTargetBody,
  ) {
    if (!!body.reviewerIdentityId === !!body.reviewerWorkgroupId)
      throw new BadRequestException('Select one identity or workgroup');
    const group = !!body.reviewerWorkgroupId;
    const targetId = body.reviewerWorkgroupId || body.reviewerIdentityId;
    const [target] = await m.query(
      group
        ? 'SELECT id,name FROM workgroups WHERE tenant_id=$1 AND id=$2'
        : 'SELECT id,display_name AS name FROM identities WHERE tenant_id=$1 AND id=$2',
      [tenant, targetId],
    );
    if (!target) throw new BadRequestException('Reviewer not found in this tenant');
    const eligible = await m.query(
      `SELECT r.id,r.display_name AS name,count(*) OVER()::int AS total FROM identities r
      WHERE r.tenant_id=$1 AND r.id<>$3 AND ${eligibleReviewerSql('r')}
        AND (($4 AND EXISTS(SELECT 1 FROM workgroup_members wm WHERE wm.tenant_id=r.tenant_id
          AND wm.workgroup_id=$2 AND wm.identity_id=r.id)) OR (NOT $4 AND r.id=$2))
      ORDER BY r.display_name,r.id LIMIT 3`,
      [tenant, targetId, item.identity_id, group],
    );
    const unchanged = group
      ? item.reviewer_workgroup_id === targetId
      : item.reviewer_identity_id === targetId;
    const eligibleCount = eligible[0]?.total ?? 0;
    return {
      name: target.name,
      kind: group ? 'workgroup' : 'identity',
      eligibleCount,
      reviewers: eligible.map((r: any) => ({ id: r.id, name: r.name })),
      canAssign: !unchanged && eligibleCount > 0,
      message: unchanged
        ? 'This review is already assigned to this reviewer.'
        : !eligibleCount
          ? 'Choose an active, independent reviewer with sign-in access, or a workgroup with at least one eligible member.'
          : group
            ? 'Any eligible current member can decide. The first decision completes this review.'
            : 'This person can review this access.',
      version: item.version,
    };
  }
  private async requireReassignmentAccess(
    m: EntityManager,
    tenant: string,
    actor: string,
    item: Item,
  ) {
    const me = await this.actor(m, tenant, actor);
    if (me.admin) return;
    if (!me.identityId || me.identityId === item.identity_id)
      throw new ForbiddenException(
        'Only administrators or the current assigned reviewer can reassign',
      );
    const members = item.reviewer_workgroup_id
      ? await m.query(
          `SELECT r.id FROM workgroup_members wm JOIN identities r ON r.tenant_id=wm.tenant_id AND r.id=wm.identity_id
        WHERE wm.tenant_id=$1 AND wm.workgroup_id=$2 AND wm.identity_id=$3
          AND ${eligibleReviewerSql('r')} FOR SHARE OF wm,r`,
          [tenant, item.reviewer_workgroup_id, me.identityId],
        )
      : [];
    if (me.identityId !== item.reviewer_identity_id && !members.length)
      throw new ForbiddenException(
        'Only administrators or the current assigned reviewer can reassign',
      );
  }
  reviewerOptions(
    tenant: string,
    actor: string,
    id: string,
    itemId: string,
    kind = 'all',
    search = '',
    offset = 0,
    targetId?: string,
  ) {
    if (!['all', 'identity', 'workgroup'].includes(kind) || search.length > 200)
      throw new BadRequestException('Invalid reviewer search');
    return this.run(tenant, actor, async (m) => {
      const campaign = await this.campaign(m, tenant, id);
      const [item]: Item[] = await m.query(
        `SELECT *,CASE WHEN target_role_id IS NOT NULL THEN 'role' ELSE 'authorization' END AS target_type,coalesce(target_role_id,target_authorization_id) AS target_id FROM certification_items WHERE tenant_id=$1 AND campaign_id=$2 AND id=$3`,
        [tenant, id, itemId],
      );
      if (!item) throw new NotFoundException('Review item not found');
      await this.requireReassignmentAccess(m, tenant, actor, item);
      if (campaign.status !== 'active' || item.decision)
        throw new ConflictException('Only unresolved active reviews can be reassigned');
      // Only names and IDs needed by this item's picker are exposed to reviewers.
      const candidates = `WITH candidates AS (
        SELECT r.id,r.display_name AS "displayName",'identity' AS kind FROM identities r
          WHERE r.tenant_id=$1 AND $2 IN ('all','identity') AND r.id<>$3 AND ${eligibleReviewerSql('r')}
        UNION ALL
        SELECT w.id,w.name AS "displayName",'workgroup' AS kind FROM workgroups w
          WHERE w.tenant_id=$1 AND $2 IN ('all','workgroup')
      ) SELECT * FROM candidates WHERE ($4='' OR strpos(lower("displayName"),lower($4))>0)
        AND ($5::uuid IS NULL OR id=$5)`;
      const parameters = [tenant, kind, item.identity_id, search.trim(), targetId || null];
      if (targetId) {
        const [target] = await m.query(candidates, parameters);
        if (!target) throw new NotFoundException('Reviewer not found');
        return target;
      }
      const [count] = await m.query(
        `SELECT count(*)::int AS total FROM (${candidates}) matches`,
        parameters,
      );
      const items = await m.query(
        `${candidates} ORDER BY "displayName",kind,id LIMIT 50 OFFSET $6`,
        [...parameters, offset],
      );
      return { items, total: count.total, offset };
    });
  }
  reassignmentPreview(
    tenant: string,
    actor: string,
    id: string,
    itemId: string,
    body: ReviewerTargetBody,
  ) {
    return this.run(tenant, actor, async (m) => {
      const campaign = await this.campaign(m, tenant, id);
      if (campaign.status !== 'active') throw new ConflictException('Campaign is not active');
      const [item]: Item[] = await m.query(
        `SELECT *,CASE WHEN target_role_id IS NOT NULL THEN 'role' ELSE 'authorization' END AS target_type,coalesce(target_role_id,target_authorization_id) AS target_id FROM certification_items WHERE tenant_id=$1 AND campaign_id=$2 AND id=$3`,
        [tenant, id, itemId],
      );
      if (!item) throw new NotFoundException('Review item not found');
      await this.requireReassignmentAccess(m, tenant, actor, item);
      if (item.decision) throw new ConflictException('Completed reviews cannot be reassigned');
      return this.reassignmentTarget(m, tenant, item, body);
    });
  }
  reassign(tenant: string, actor: string, id: string, itemId: string, body: ReassignBody) {
    return this.run(tenant, actor, async (m) => {
      const campaign = await this.campaign(m, tenant, id, true);
      if (campaign.status !== 'active') throw new ConflictException('Campaign is not active');
      const [item]: Item[] = await m.query(
        `SELECT *,CASE WHEN target_role_id IS NOT NULL THEN 'role' ELSE 'authorization' END AS target_type,coalesce(target_role_id,target_authorization_id) AS target_id FROM certification_items WHERE tenant_id=$1 AND campaign_id=$2 AND id=$3 FOR UPDATE`,
        [tenant, id, itemId],
      );
      if (!item) throw new NotFoundException('Review item not found');
      await this.requireReassignmentAccess(m, tenant, actor, item);
      if (item.decision || item.version !== body.version)
        throw new ConflictException('Review changed; reload before reassigning');
      const preview = await this.reassignmentTarget(m, tenant, item, body);
      if (!preview.canAssign || !body.comment.trim())
        throw new BadRequestException(preview.message || 'Provide a reason for reassignment');
      await m.query(
        `UPDATE certification_items SET reviewer_identity_id=$4,reviewer_workgroup_id=$5,resolution_reason=$6,next_reminder_at=now()+interval '1 day'
        WHERE tenant_id=$1 AND campaign_id=$2 AND id=$3`,
        [
          tenant,
          id,
          itemId,
          body.reviewerIdentityId || null,
          body.reviewerWorkgroupId || null,
          body.comment.trim(),
        ],
      );
      await this.notify(m, tenant, itemId, body.reviewerIdentityId || null, campaign);
      return { reassigned: true };
    });
  }
  close(tenant: string, actor: string, id: string, comment = '') {
    return this.run(tenant, actor, async (m) => {
      await this.admin(m, tenant, actor);
      const campaign = await this.campaign(m, tenant, id, true);
      if (campaign.status === 'closed') throw new ConflictException('Campaign is already closed');
      const [row] = await m.query(
        'SELECT count(*)::int AS pending FROM certification_items WHERE tenant_id=$1 AND campaign_id=$2 AND decision IS NULL',
        [tenant, id],
      );
      if (row.pending && !comment.trim())
        throw new BadRequestException(
          'Explain why the campaign is closing with unresolved reviews',
        );
      await m.query(
        "UPDATE certification_campaigns SET status='closed',closed_at=now(),closed_by=$3,close_comment=$4 WHERE tenant_id=$1 AND id=$2",
        [tenant, id, actor, comment.trim() || null],
      );
      return { closed: true, unresolved: row.pending };
    });
  }
  export(tenant: string, actor: string, id: string) {
    return this.run(tenant, actor, async (m) => {
      await this.admin(m, tenant, actor);
      // Freeze campaign decisions/reassignments while assembling the evidence export.
      await this.campaign(m, tenant, id, true);
      const data = await this.detailsIn(m, tenant, actor, id, 0, 2001);
      if (data.total > 2000) throw new BadRequestException('Export exceeds the campaign limit');
      const history = await m.query(
        `SELECT e.entity_id,e.actor,e.occurred_at,e.before_data->>'reviewer_identity_id' AS previous_reviewer,
        e.after_data->>'reviewer_identity_id' AS reviewer,
        e.before_data->>'reviewer_workgroup_id' AS previous_workgroup,e.after_data->>'reviewer_workgroup_id' AS workgroup,e.after_data->>'resolution_reason' AS reason FROM audit_events e
        WHERE e.tenant_id=$1 AND e.entity_type='certification_items' AND e.entity_id IN(SELECT id FROM certification_items WHERE tenant_id=$1 AND campaign_id=$2)
        AND (e.before_data->>'reviewer_identity_id' IS DISTINCT FROM e.after_data->>'reviewer_identity_id'
          OR e.before_data->>'reviewer_workgroup_id' IS DISTINCT FROM e.after_data->>'reviewer_workgroup_id') ORDER BY e.sequence`,
        [tenant, id],
      );
      const header = [
        'campaign',
        'campaignState',
        'scope',
        'deadline',
        'launchedAt',
        'closedAt',
        'closeComment',
        'item',
        'identity',
        'target',
        'reviewer',
        'reviewerIdentityId',
        'reviewerWorkgroupId',
        'reviewerWorkgroup',
        'decidedBy',
        'decision',
        'comment',
        'decidedAt',
        'snapshot',
        'remediation',
        'reviewerHistory',
      ];
      const rows = data.items.map((item: any) => [
        data.campaign.name,
        data.campaign.status,
        {
          applicationId: data.campaign.application_id,
          identityType: data.campaign.identity_type,
          membershipType: data.campaign.membership_type,
          identityIds: data.campaign.identity_ids,
          roleIds: data.campaign.role_ids,
          authorizationIds: data.campaign.authorization_ids,
        },
        data.campaign.due_at,
        (data.campaign as any).launched_at,
        (data.campaign as any).closed_at,
        (data.campaign as any).close_comment,
        item.id,
        item.snapshot.identityName,
        item.snapshot.targetName,
        item.decision_reviewer_name ?? item.reviewer_name,
        item.decision_reviewer_id ?? item.reviewer_identity_id,
        item.reviewer_workgroup_id,
        item.decision_workgroup_name ?? item.reviewer_workgroup_name,
        item.decided_by,
        item.decision ?? 'unresolved',
        item.comment,
        item.decided_at,
        item.snapshot,
        item.operations,
        history.filter((h: any) => h.entity_id === item.id),
      ]);
      return {
        filename: `certification-${id}.csv`,
        csv: [header, ...rows].map((row) => row.map(certificationCsvCell).join(',')).join('\r\n'),
        total: rows.length,
        executedAt: new Date().toISOString(),
      };
    });
  }
  async remind() {
    // Discovery exposes only due tenant IDs; all work still runs inside tenant RLS.
    const tenants = await this.source.query(
      'SELECT tenant_id AS id FROM due_certification_tenants()',
    );
    for (const tenant of tenants)
      await this.run(tenant.id, 'system:certification-reminders', async (m) => {
        const rows = await m.query(
          `SELECT i.id,i.reviewer_identity_id,c.id AS campaign_id,c.name,c.due_at FROM certification_items i
        JOIN certification_campaigns c ON c.tenant_id=i.tenant_id AND c.id=i.campaign_id
        WHERE i.tenant_id=$1 AND c.status='active' AND i.decision IS NULL AND i.next_reminder_at<=now() AND ${availableReviewerSql}
        ORDER BY i.next_reminder_at LIMIT 100 FOR UPDATE OF i SKIP LOCKED`,
          [tenant.id],
        );
        for (const row of rows) {
          await this.notify(
            m,
            tenant.id,
            row.id,
            row.reviewer_identity_id,
            { ...row, id: row.campaign_id },
            true,
          );
          await m.query(
            "UPDATE certification_items SET next_reminder_at=now()+interval '1 day' WHERE tenant_id=$1 AND id=$2",
            [tenant.id, row.id],
          );
        }
      });
  }
}
