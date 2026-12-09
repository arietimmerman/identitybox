import { renderWorkflowText, variableValues } from '../../contracts/workflow-variables';
import { shouldRun, validateAnswers } from './workflow-forms';
import type { FormAnswers } from '../../contracts/workflow';
import { validOffset, validSearch } from '../../platform/validation/pagination';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { targetColumns, targetReference } from '../../contracts/access-target';
import { lockGovernance } from '../../platform/database/governance-lock';
import { TenantContext } from '../../platform/database/tenant-context';
import { Application } from '../applications/application.entity';
import { Authorization, AuthorizationAssignment } from '../applications/entitlement.entities';
import { Identity } from '../identities/identity.entity';
import { revokeAssignments } from '../provisioning/access-fulfillment';
import { ProvisioningOperation } from '../provisioning/provisioning-operation.entity';
import { Provisioning } from '../provisioning/provisioning.service';
import { assertRoleEligibility } from '../roles/role-eligibility';
import { RoleAssignment } from '../roles/role-membership.entities';
import { Role } from '../roles/role.entity';
import { SegregationOfDuties } from '../segregation-of-duties/segregation-of-duties.service';
import { Workgroup, WorkgroupMember } from '../workgroups/workgroup.entities';
import {
  AccessApproval,
  AccessNotification,
  AccessRequest,
  AccessRequestItem,
  AccessRequestPolicy,
  AccessWorkflow,
  AccessWorkflowBinding,
} from './access-request.entities';
import { DecisionBody, SubmitRequestBody } from './access-requests.dto';
import {
  AccessTarget,
  Delegation,
  isUuid,
  Step,
  validatePolicy,
  validSteps,
} from './access-requests.policy';
import { pendingApprovals } from './approval-queries';
import { CatalogItem, catalogOptionsQuery } from './catalog-options';
import {
  RecipientFilterSelection,
  recipientFilterSelections,
  recipientOptionsQuery,
} from './recipient-options';

@Injectable()
export class AccessRequests {
  constructor(
    private readonly context: TenantContext,
    private readonly provisioning: Provisioning,
    private readonly duties: SegregationOfDuties,
  ) {}
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  async requester(m: EntityManager, tenant: string, userId: string) {
    const rows = await m.query(
      `SELECT i.*, i.display_name AS "displayName", i.manager_id AS "managerId" FROM users u JOIN identities i ON i.tenant_id=u.tenant_id AND i.id=u.identity_id
      WHERE u.tenant_id=$1 AND u.id=$2 AND i.status='active'`,
      [tenant, userId],
    );
    if (rows.length !== 1)
      throw new ForbiddenException(
        'Your login is not linked to an active governed identity. Contact your administrator.',
      );
    return rows[0] as Identity;
  }
  async policy(m: EntityManager, tenant: string) {
    return (
      (await m.findOneBy(AccessRequestPolicy, { tenantId: tenant })) ??
      m.create(AccessRequestPolicy, { tenantId: tenant, allowSelf: true, delegation: [] })
    );
  }
  async eligible(
    m: EntityManager,
    tenant: string,
    requester: Identity,
    candidate: Identity,
    delegation: Delegation[],
    selections?: RecipientFilterSelection[],
  ) {
    if (requester.id === candidate.id) return true;
    if (delegation.some((rule) => rule.type === 'filter')) {
      const compiled = selections ?? (await recipientFilterSelections(m, tenant, delegation));
      const query = recipientOptionsQuery(
        tenant,
        requester,
        false,
        delegation,
        '',
        0,
        candidate.id,
        compiled,
      );
      const [page] = await m.query(query.sql, query.parameters);
      return page.items.length > 0;
    }
    for (const rule of delegation) {
      if (rule.type === 'owner') {
        if (
          candidate.ownerIdentityId === requester.id ||
          (candidate.ownerWorkgroupId &&
            (await m.existsBy(WorkgroupMember, {
              tenantId: tenant,
              workgroupId: candidate.ownerWorkgroupId,
              identityId: requester.id,
            })))
        )
          return true;
      } else if (rule.type === 'attribute') {
        const source = requester.attributes?.[rule.key],
          value = candidate.attributes?.[rule.key];
        if (
          source !== undefined &&
          source !== null &&
          value !== undefined &&
          value !== null &&
          JSON.stringify(source) === JSON.stringify(value)
        )
          return true;
      } else if (rule.type === 'manager') {
        let managerId = candidate.managerId,
          depth = 0;
        const seen = new Set<string>();
        while (managerId && !seen.has(managerId) && depth < 1000) {
          if (managerId === requester.id) {
            if (rule.depth === 'hierarchy' || depth === 0) return true;
            break;
          }
          seen.add(managerId);
          depth++;
          const manager = await m.findOne(Identity, {
            where: { tenantId: tenant, id: managerId },
            select: { id: true, managerId: true },
          });
          managerId = manager?.managerId ?? null;
        }
      }
    }
    return false;
  }
  async recipientOptions(tenant: string, actor: string, search = '', offset = 0, id?: string) {
    if (!validSearch(search) || !validOffset(offset, 10000000))
      throw new BadRequestException('Invalid recipient search or offset');
    return this.run(tenant, actor, async (m) => {
      const requester = await this.requester(m, tenant, actor);
      const policy = await this.policy(m, tenant);
      const selections = await recipientFilterSelections(
        m,
        tenant,
        policy.delegation as Delegation[],
      );
      const query = recipientOptionsQuery(
        tenant,
        requester,
        policy.allowSelf,
        policy.delegation as Delegation[],
        search,
        offset,
        id,
        selections,
      );
      const [page] = await m.query(query.sql, query.parameters);
      return {
        items: page.items as { id: string; displayName: string; email: string | null }[],
        total: page.total as number,
        offset,
        limit: 50,
      };
    });
  }
  async recipientOption(tenant: string, actor: string, id: string) {
    const page = await this.recipientOptions(tenant, actor, '', 0, id);
    if (!page.items.length) throw new NotFoundException('Eligible recipient not found');
    return page.items[0];
  }
  async catalogPage(
    tenant: string,
    actor: string,
    search = '',
    type = 'all',
    application = '',
    offset = 0,
  ) {
    if (
      !validSearch(search) ||
      !['all', 'role', 'authorization'].includes(type) ||
      typeof application !== 'string' ||
      application.length > 200 ||
      !validOffset(offset, 10000000)
    )
      throw new BadRequestException('Invalid catalog search or page');
    return this.run(tenant, actor, async (m) => {
      const self = await this.requester(m, tenant, actor),
        policy = await this.policy(m, tenant);
      const query = catalogOptionsQuery(tenant, search, type, application, offset);
      const [page] = await m.query(query.sql, query.parameters);
      return {
        items: page.items as CatalogItem[],
        total: page.total as number,
        offset,
        limit: 50,
        allowSelf: policy.allowSelf,
        canRequestForOthers: policy.delegation.length > 0,
        requester: { id: self.id, displayName: self.displayName, email: self.email },
      };
    });
  }
  async catalog(m: EntityManager, tenant: string) {
    const bindings = await m.find(AccessWorkflowBinding, {
      where: { tenantId: tenant, action: 'grant' },
    });
    const workflows = bindings.length
      ? await m.find(AccessWorkflow, {
          where: {
            tenantId: tenant,
            active: true,
            id: In([...new Set(bindings.map((b) => b.workflowId))]),
          },
        })
      : [];
    const active = new Set(workflows.map((w) => w.id));
    const requestable = bindings.filter((b) => active.has(b.workflowId));
    const roles = requestable.filter((b) => b.targetType === 'role');
    const auths = requestable.filter((b) => b.targetType === 'authorization');
    const roleRows = roles.length
      ? await m.find(Role, {
          where: { tenantId: tenant, status: 'active', id: In(roles.map((b) => b.targetId)) },
        })
      : [];
    const authRows = auths.length
      ? await m.find(Authorization, {
          where: { tenantId: tenant, status: 'active', id: In(auths.map((b) => b.targetId)) },
        })
      : [];
    return [
      ...roleRows.map((r) => ({
        targetType: 'role' as const,
        targetId: r.id,
        name: r.name,
        description: r.description,
        application: null,
        workflowId: requestable.find((b) => b.targetType === 'role' && b.targetId === r.id)!
          .workflowId,
      })),
      ...authRows.map((a) => ({
        targetType: 'authorization' as const,
        targetId: a.id,
        name: a.name,
        description: a.description,
        application: a.applicationId,
        workflowId: requestable.find(
          (b) => b.targetType === 'authorization' && b.targetId === a.id,
        )!.workflowId,
      })),
    ];
  }
  async recipients(
    m: EntityManager,
    tenant: string,
    item: AccessRequestItem,
    requesterId: string,
    step: Step,
    approverIds: string[],
  ) {
    if (step.type !== 'notification') return [];
    const ids = new Set<string>();
    for (const recipient of step.recipients) {
      if (recipient.type === 'requester') ids.add(requesterId);
      if (recipient.type === 'subject') ids.add(item.identityId);
      if (recipient.type === 'approvers') approverIds.forEach((id) => ids.add(id));
      if (recipient.type === 'identity') ids.add(recipient.identityId!);
      if (recipient.type === 'workgroup')
        (await this.workgroupMembers(m, tenant, recipient.workgroupId!)).forEach((id) =>
          ids.add(id),
        );
    }
    return [...ids].length
      ? m.find(Identity, { where: { tenantId: tenant, id: In([...ids]), status: 'active' } })
      : [];
  }
  async workgroupMembers(m: EntityManager, tenant: string, workgroupId: string) {
    if (!(await m.existsBy(Workgroup, { tenantId: tenant, id: workgroupId })))
      throw new BadRequestException('Workflow workgroup not found');
    return (
      await m.find(WorkgroupMember, {
        where: { tenantId: tenant, workgroupId },
        order: { identityId: 'ASC' },
      })
    ).map((member) => member.identityId);
  }
  async owner(m: EntityManager, tenant: string, item: AccessRequestItem) {
    const target =
      item.targetType === 'role'
        ? await m.findOneBy(Role, { tenantId: tenant, id: item.targetId })
        : await m.findOneBy(Authorization, { tenantId: tenant, id: item.targetId });
    if (target?.ownerIdentityId) return [target.ownerIdentityId];
    if (target?.ownerWorkgroupId) return this.workgroupMembers(m, tenant, target.ownerWorkgroupId);
    return [];
  }
  async resolvedApprovers(
    m: EntityManager,
    tenant: string,
    item: AccessRequestItem,
    requesterId: string,
    step: Extract<Step, { type: 'approval' }>,
  ) {
    const subject = await m.findOneBy(Identity, { tenantId: tenant, id: item.identityId });
    if (!subject) throw new BadRequestException('Requested identity no longer exists');
    const result: string[] = [];
    const seen = new Set<string>();
    for (const ref of step.approvers) {
      const ids =
        ref.type === 'subjectOwner'
          ? subject.ownerIdentityId
            ? [subject.ownerIdentityId]
            : subject.ownerWorkgroupId
              ? await this.workgroupMembers(m, tenant, subject.ownerWorkgroupId)
              : []
          : ref.type === 'manager'
            ? [subject.managerId].filter((id): id is string => !!id)
            : ref.type === 'targetOwner'
              ? await this.owner(m, tenant, item)
              : ref.type === 'workgroup'
                ? await this.workgroupMembers(m, tenant, ref.workgroupId!)
                : [ref.identityId!];
      // Resolve login eligibility in batches rather than querying once per workgroup member.
      let eligible = false;
      for (let offset = 0; offset < ids.length; offset += 500) {
        const rows: { id: string }[] = await m.query(
          `SELECT i.id FROM identities i
           WHERE i.tenant_id=$1 AND i.id=ANY($2::uuid[]) AND i.status='active'
             AND i.id<>$3 AND i.id<>$4
             AND EXISTS (SELECT 1 FROM users u WHERE u.tenant_id=i.tenant_id
               AND u.identity_id=i.id AND platform_user_enabled(u.tenant_id,u.id))`,
          [tenant, ids.slice(offset, offset + 500), requesterId, item.identityId],
        );
        const allowed = new Set(rows.map((row) => row.id));
        for (const id of ids.slice(offset, offset + 500)) {
          if (!allowed.has(id)) continue;
          eligible = true;
          if (!seen.has(id)) {
            seen.add(id);
            result.push(id);
          }
        }
      }
      if (!eligible)
        throw new BadRequestException(
          'Workflow has no eligible approver after self-approval rules',
        );
    }
    return result;
  }
  async notification(
    m: EntityManager,
    tenant: string,
    item: AccessRequestItem,
    requesterId: string,
    step: Step,
    currentApprovers: string[],
  ) {
    const recipients = await this.recipients(m, tenant, item, requesterId, step, currentApprovers);
    const target =
      item.targetType === 'role'
        ? await m.findOneBy(Role, { tenantId: tenant, id: item.targetId })
        : await m.findOneBy(Authorization, { tenantId: tenant, id: item.targetId });
    const title =
      step.type === 'notification'
        ? renderWorkflowText(step.title || 'Access request update', item.formResponses ?? {}, 200)
        : 'Access request update';
    const message =
      step.type === 'notification'
        ? renderWorkflowText(
            step.message ||
              `There is an update to the access request for ${target?.name ?? 'access'}.`,
            item.formResponses ?? {},
          )
        : '';
    for (const identity of recipients)
      await m.save(
        AccessNotification,
        m.create(AccessNotification, {
          tenantId: tenant,
          itemId: item.id,
          identityId: identity.id,
          subject: `${item.action === 'remove' ? 'Remove access: ' : ''}${title}`,
          message: `${item.action === 'remove' ? 'Action: remove access. ' : ''}${message}`,
          emailStatus: identity.email ? 'pending' : 'failed',
        }),
      );
  }
  async terminalNotification(
    m: EntityManager,
    tenant: string,
    request: AccessRequest,
    item: AccessRequestItem,
  ) {
    const ids = [...new Set([request.requesterIdentityId, item.identityId])];
    const people = await m.find(Identity, {
      where: { tenantId: tenant, id: In(ids), status: 'active' },
    });
    const target =
      item.targetType === 'role'
        ? await m.findOneBy(Role, { tenantId: tenant, id: item.targetId })
        : await m.findOneBy(Authorization, { tenantId: tenant, id: item.targetId });
    for (const identity of people)
      await m.save(
        AccessNotification,
        m.create(AccessNotification, {
          tenantId: tenant,
          itemId: item.id,
          identityId: identity.id,
          subject: `${item.action === 'remove' ? 'Access removal' : 'Access'} request ${item.status}`,
          message: `The ${item.action === 'remove' ? 'removal ' : ''}request for ${target?.name ?? 'access'} for ${people.find((p) => p.id === item.identityId)?.displayName ?? 'an identity'} was ${item.status}.`,
          emailStatus: identity.email ? 'pending' : 'failed',
        }),
      );
  }
  async advance(
    m: EntityManager,
    tenant: string,
    request: AccessRequest,
    item: AccessRequestItem,
    fromIndex: number,
  ) {
    const approversSoFar = (
      await m.find(AccessApproval, { where: { tenantId: tenant, itemId: item.id } })
    ).map((a) => a.approverIdentityId);
    for (let index = fromIndex; index < item.workflowSteps.length; index++) {
      const step = item.workflowSteps[index] as Step;
      item.currentStep = index;
      if (!shouldRun(step, item.formResponses ?? {})) {
        item.skippedSteps = [...(item.skippedSteps ?? []), index];
        await m.save(AccessRequestItem, item);
        continue;
      }
      if (step.type === 'form') {
        await m.save(AccessRequestItem, item);
        await this.notification(
          m,
          tenant,
          item,
          request.requesterIdentityId,
          {
            type: 'notification',
            recipients: [{ type: 'requester' }],
            title: 'More information needed',
            message: `Complete the requested form in My requests to continue.`,
          },
          [],
        );
        return;
      }
      if (step.type === 'notification') {
        await this.notification(m, tenant, item, request.requesterIdentityId, step, [
          ...new Set(approversSoFar),
        ]);
        await m.save(AccessRequestItem, item);
        continue;
      }
      const resolved = await this.resolvedApprovers(
        m,
        tenant,
        item,
        request.requesterIdentityId,
        step,
      );
      const approvals = resolved.map((id, position) =>
        m.create(AccessApproval, {
          tenantId: tenant,
          itemId: item.id,
          stepIndex: index,
          approverIdentityId: id,
          status: step.mode === 'parallel' || position === 0 ? 'pending' : 'waiting',
        }),
      );
      await m.save(AccessApproval, approvals);
      await m.save(AccessRequestItem, item);
      return;
    }
    if (item.action === 'remove') await this.remove(m, tenant, item);
    else await this.grant(m, tenant, item);
    item.status = 'approved';
    item.currentStep = item.workflowSteps.length;
    await m.save(AccessRequestItem, item);
    await this.terminalNotification(m, tenant, request, item);
    await this.updateParent(m, tenant, request.id);
  }
  async grant(m: EntityManager, tenant: string, item: AccessRequestItem) {
    if (item.targetType === 'role') {
      const identity = await m.findOneByOrFail(Identity, { tenantId: tenant, id: item.identityId });
      await assertRoleEligibility(m, tenant, item.targetId, identity.kind);
    }
    await this.duties.assertRequest(m, tenant, item.identityId, [
      { targetType: item.targetType, targetId: item.targetId },
    ]);
    if (
      await this.effectiveGrant(m, tenant, item.identityId, {
        targetType: item.targetType,
        targetId: item.targetId,
      })
    ) {
      await this.provisioning.queueRequestIn(m, tenant, item);
      return;
    }
    let assignmentId: string;
    if (item.targetType === 'role') {
      if (!(await m.existsBy(Role, { tenantId: tenant, id: item.targetId, status: 'active' })))
        throw new ConflictException('Requested role is no longer active');
      const assignment = await m.save(
        RoleAssignment,
        m.create(RoleAssignment, {
          tenantId: tenant,
          identityId: item.identityId,
          roleId: item.targetId,
          source: 'access-request',
          reason: `Approved request ${item.requestId}`,
        }),
      );
      assignmentId = assignment.id;
    } else {
      if (
        !(await m.existsBy(Authorization, {
          tenantId: tenant,
          id: item.targetId,
          status: 'active',
        }))
      )
        throw new ConflictException('Requested authorization is no longer active');
      const assignment = await m.save(
        AuthorizationAssignment,
        m.create(AuthorizationAssignment, {
          tenantId: tenant,
          identityId: item.identityId,
          authorizationId: item.targetId,
          source: 'access-request',
          reason: `Approved request ${item.requestId}`,
        }),
      );
      assignmentId = assignment.id;
    }
    await m.query(
      `INSERT INTO request_item_${item.targetType}_assignments(tenant_id,item_id,identity_id,target_${item.targetType}_id,assignment_id) VALUES($1,$2,$3,$4,$5)`,
      [tenant, item.id, item.identityId, item.targetId, assignmentId],
    );
    item.assignmentIds = [assignmentId];
    await this.provisioning.queueRequestIn(m, tenant, item);
  }
  async remove(m: EntityManager, tenant: string, item: AccessRequestItem) {
    const changed = await revokeAssignments(m, tenant, item, `Removal request ${item.requestId}`);
    item.fulfillmentNote = changed
      ? 'Selected direct assignments revoked. Other valid grants are preserved.'
      : 'Selected assignments were already revoked or expired. Other grants are preserved.';
    await this.provisioning.queueRequestIn(m, tenant, item);
  }
  private async defaultRemovalWorkflow(m: EntityManager, tenant: string) {
    // Serialize lazy creation within this tenant without imposing a global lock.
    await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      tenant + ':default-removal',
    ]);
    const name = 'Default access removal (no approvals)';
    const existing = await m.findOneBy(AccessWorkflow, { tenantId: tenant, name });
    if (existing) return existing;
    return m.save(
      AccessWorkflow,
      m.create(AccessWorkflow, {
        tenantId: tenant,
        name,
        active: true,
        steps: [
          {
            type: 'notification',
            recipients: [{ type: 'requester' }],
            title: 'Access removal requested',
          },
        ],
      }),
    );
  }
  async removalCatalog(tenant: string, userId: string, identityId: string) {
    return this.run(tenant, userId, async (m) => {
      const requester = await this.requester(m, tenant, userId),
        policy = await this.policy(m, tenant);
      const identity = await m.findOneBy(Identity, {
        tenantId: tenant,
        id: identityId,
        status: 'active',
      });
      if (
        !identity ||
        (identity.id === requester.id && !policy.allowSelf) ||
        !(await this.eligible(m, tenant, requester, identity, policy.delegation as Delegation[]))
      )
        throw new ForbiddenException('You cannot request access changes for this identity');
      const entries = await m.query(
        `SELECT a.id AS "assignmentId",a.role_id AS "targetId",'role' AS "targetType",r.name,a.source,a.valid_until AS "validUntil"
          FROM role_assignments a JOIN roles r ON r.tenant_id=a.tenant_id AND r.id=a.role_id
          WHERE a.tenant_id=$1 AND a.identity_id=$2 AND a.status='active' AND (a.valid_until IS NULL OR a.valid_until>now())
        UNION ALL SELECT a.id,a.authorization_id,'authorization',r.name,a.source,a.valid_until
          FROM authorization_assignments a JOIN authorizations r ON r.tenant_id=a.tenant_id AND r.id=a.authorization_id
          WHERE a.tenant_id=$1 AND a.identity_id=$2 AND a.status='active' AND (a.valid_until IS NULL OR a.valid_until>now())`,
        [tenant, identityId],
      );
      const fallback = await this.defaultRemovalWorkflow(m, tenant);
      const bindings = await m.query(
        `SELECT b.*,w.active FROM access_workflow_bindings b JOIN access_workflows w ON w.tenant_id=b.tenant_id AND w.id=b.workflow_id WHERE b.tenant_id=$1 AND b.action='remove'`,
        [tenant],
      );
      const canRemove = (entry: any) => {
        const binding = bindings.find(
          (b: any) =>
            (b.target_role_id ? 'role' : 'authorization') === entry.targetType &&
            (b.target_role_id ?? b.target_authorization_id) === entry.targetId,
        );
        return binding ? binding.active : fallback.active;
      };
      const inherited = await m.query(
        `WITH RECURSIVE grants(root,id) AS (
        SELECT r.role_id,r.role_id FROM role_assignments r WHERE r.tenant_id=$1 AND r.identity_id=$2 AND r.status='active' AND r.valid_from<=now() AND (r.valid_until IS NULL OR r.valid_until>now())
        UNION SELECT g.root,i.included_role_id FROM grants g JOIN role_inclusions i ON i.tenant_id=$1 AND i.role_id=g.id
      ) SELECT DISTINCT 'authorization' AS "targetType",a.id AS "targetId",a.name,r.name AS "viaRole" FROM grants g
        JOIN roles r ON r.tenant_id=$1 AND r.id=g.root JOIN role_authorizations ra ON ra.tenant_id=$1 AND ra.role_id=g.id
        JOIN authorizations a ON a.tenant_id=$1 AND a.id=ra.authorization_id
        UNION SELECT DISTINCT 'role',r.id,r.name,parent.name FROM grants g JOIN roles r ON r.tenant_id=$1 AND r.id=g.id
        JOIN roles parent ON parent.tenant_id=$1 AND parent.id=g.root WHERE g.id<>g.root`,
        [tenant, identityId],
      );
      return {
        items: entries.map((entry: any) => ({
          ...entry,
          removable: entry.source !== 'assignment-rule' && canRemove(entry),
          explanation:
            entry.source === 'assignment-rule'
              ? 'Managed by an automatic role rule. Change the rule to remove this assignment.'
              : !canRemove(entry)
                ? 'The removal workflow is inactive.'
                : 'Only this assignment will be removed; other grants remain.',
        })),
        inherited,
      };
    });
  }
  async updateParent(m: EntityManager, tenant: string, requestId: string) {
    const request = await m.findOne(AccessRequest, {
      where: { tenantId: tenant, id: requestId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!request) return;
    const items = await m.findBy(AccessRequestItem, { tenantId: tenant, requestId });
    if (items.some((i) => i.status === 'pending')) return;
    const statuses = new Set(items.map((i) => i.status));
    request.status =
      statuses.size === 1 ? ([...statuses][0] as AccessRequest['status']) : 'partial';
    await m.save(AccessRequest, request);
  }
  async effectiveGrant(m: EntityManager, tenant: string, subject: string, target: AccessTarget) {
    return (await this.effectiveAssignment(m, tenant, subject, target)) !== null;
  }
  async effectiveAssignment(
    m: EntityManager,
    tenant: string,
    subject: string,
    target: AccessTarget,
  ): Promise<{ name: string; source: string } | null> {
    const table = target.targetType === 'role' ? 'role_assignments' : 'authorization_assignments';
    const targets = target.targetType === 'role' ? 'roles' : 'authorizations';
    const field = target.targetType === 'role' ? 'role_id' : 'authorization_id';
    const rows = await m.query(
      `SELECT t.name, a.source FROM ${table} a
      JOIN ${targets} t ON t.tenant_id=a.tenant_id AND t.id=a.${field}
      WHERE a.tenant_id=$1 AND a.identity_id=$2 AND a.${field}=$3
        AND a.status='active' AND a.valid_from<=now() AND (a.valid_until IS NULL OR a.valid_until>now())
      ORDER BY (a.source='assignment-rule') DESC, a.id LIMIT 1`,
      [tenant, subject, target.targetId],
    );
    return rows[0] ?? null;
  }
  async submit(tenant: string, userId: string, body: SubmitRequestBody) {
    const action = body.action ?? 'grant';
    if (!['grant', 'remove'].includes(action))
      throw new BadRequestException('Invalid request action');
    if (action === 'remove' && body.identityIds.length !== 1)
      throw new BadRequestException('Select one identity per removal request');
    if (
      body.targets.some(
        (t) => !t || !['role', 'authorization'].includes(t.targetType) || !isUuid(t.targetId),
      ) ||
      new Set(body.targets.map((t) => `${t.targetType}:${t.targetId}`)).size !== body.targets.length
    )
      throw new BadRequestException('Invalid or duplicate access targets');
    if (body.identityIds.length * body.targets.length > 100)
      throw new BadRequestException(
        'A request can contain at most 100 identity and access combinations',
      );
    return this.run(tenant, userId, async (m) => {
      await lockGovernance(m, tenant);
      const requester = await this.requester(m, tenant, userId),
        policy = await this.policy(m, tenant);
      const delegation = validatePolicy({
        allowSelf: policy.allowSelf,
        delegation: policy.delegation as Delegation[],
      });
      const selections = await recipientFilterSelections(m, tenant, delegation);
      const identities = await m.find(Identity, {
        where: { tenantId: tenant, id: In(body.identityIds), status: 'active' },
      });
      if (identities.length !== body.identityIds.length)
        throw new BadRequestException('One or more requested identities are unavailable');
      for (const identity of identities) {
        if (identity.id === requester.id && !policy.allowSelf)
          throw new ForbiddenException('Self-service requests are disabled');
        if (!(await this.eligible(m, tenant, requester, identity, delegation, selections)))
          throw new ForbiddenException(
            'You cannot request access for one or more selected identities',
          );
      }
      if (action === 'grant') {
        for (const identity of identities)
          for (const target of body.targets)
            if (target.targetType === 'role')
              await assertRoleEligibility(m, tenant, target.targetId, identity.kind);
        // Validate only this cart; request submission must not load a tenant's entire catalog.
        for (const targetType of ['role', 'authorization'] as const) {
          const ids = body.targets
            .filter((t) => t.targetType === targetType)
            .map((t) => t.targetId);
          if (!ids.length) continue;
          const rows =
            targetType === 'role'
              ? await m.find(Role, {
                  where: { tenantId: tenant, status: 'active', id: In(ids) },
                  select: { id: true },
                })
              : await m.find(Authorization, {
                  where: { tenantId: tenant, status: 'active', id: In(ids) },
                  select: { id: true },
                });
          if (rows.length !== ids.length)
            throw new BadRequestException('One or more selected items are not requestable');
        }
      }
      const bindings = await m.find(AccessWorkflowBinding, {
        where: body.targets.map((target) => ({
          tenantId: tenant,
          action,
          ...targetReference(target),
        })),
      });
      const workflows = bindings.length
        ? await m.find(AccessWorkflow, {
            where: {
              tenantId: tenant,
              id: In([...new Set(bindings.map((b) => b.workflowId))]),
              active: true,
            },
          })
        : [];
      if (action === 'grant') {
        for (const target of body.targets) {
          const binding = bindings.find(
            (b) => b.targetType === target.targetType && b.targetId === target.targetId,
          );
          if (!workflows.some((w) => w.id === binding?.workflowId))
            throw new BadRequestException('A selected item has no active workflow');
        }
        for (const identity of [...identities].sort((a, b) => a.id.localeCompare(b.id)))
          await this.duties.assertRequest(m, tenant, identity.id, body.targets);
      }
      const request = await m.save(
        AccessRequest,
        m.create(AccessRequest, {
          tenantId: tenant,
          requesterIdentityId: requester.id,
          action,
          comment: body.comment?.trim() || null,
        }),
      );
      for (const identity of identities)
        for (const target of body.targets) {
          let assignmentIds: string[] = [];
          if (action === 'remove') {
            if (
              !Array.isArray(target.assignmentIds) ||
              !target.assignmentIds.length ||
              target.assignmentIds.length > 100 ||
              target.assignmentIds.some((id) => !isUuid(id)) ||
              new Set(target.assignmentIds).size !== target.assignmentIds.length
            )
              throw new BadRequestException('Select valid direct assignments to remove');
            const table =
              target.targetType === 'role' ? 'role_assignments' : 'authorization_assignments';
            const field = target.targetType === 'role' ? 'role_id' : 'authorization_id';
            const rows = await m.query(
              `SELECT id FROM ${table} WHERE tenant_id=$1 AND identity_id=$2 AND ${field}=$3 AND id=ANY($4::uuid[]) AND status='active' AND source<>'assignment-rule' AND (valid_until IS NULL OR valid_until>now()) FOR UPDATE`,
              [tenant, identity.id, target.targetId, target.assignmentIds],
            );
            if (rows.length !== target.assignmentIds.length)
              throw new ConflictException('An assignment is no longer removable; reload access');
            assignmentIds = [...target.assignmentIds];
          }
          if (action === 'grant') {
            const assignment = await this.effectiveAssignment(m, tenant, identity.id, target);
            if (assignment) {
              const kind = target.targetType === 'role' ? 'role' : 'entitlement';
              const source =
                assignment.source === 'assignment-rule' ? ' automatically by a role rule' : '';
              throw new ConflictException(
                `${identity.displayName} already has the ${kind} "${assignment.name}" assigned${source}. ` +
                  'An assignment does not confirm provisioned access. Check the identity’s Access and Roles for assignment and provisioning details.',
              );
            }
          }
          const binding = bindings.find(
            (b) => b.targetType === target.targetType && b.targetId === target.targetId,
          );
          const fallback =
            action === 'remove' && !binding ? await this.defaultRemovalWorkflow(m, tenant) : null;
          const workflow = fallback?.active
            ? fallback
            : workflows.find((w) => w.id === binding?.workflowId);
          if (!workflow) throw new BadRequestException('A selected item has no active workflow');
          const steps = validSteps(workflow.steps as Step[], !fallback);
          const item = await m.save(
            AccessRequestItem,
            m.create(AccessRequestItem, {
              tenantId: tenant,
              requestId: request.id,
              identityId: identity.id,
              action,
              ...targetColumns(target),
              workflowId: workflow.id,
              workflowSteps: steps,
            }),
          );
          item.targetType = target.targetType;
          item.targetId = target.targetId;
          item.assignmentIds = assignmentIds;
          if (assignmentIds.length) {
            const kind = target.targetType;
            await m.query(
              `INSERT INTO request_item_${kind}_assignments(tenant_id,item_id,identity_id,target_${kind}_id,assignment_id)
              SELECT $1,$2,$3,$4,unnest($5::uuid[])`,
              [tenant, item.id, identity.id, target.targetId, assignmentIds],
            );
          }
          await this.advance(m, tenant, request, item, 0);
        }
      await this.updateParent(m, tenant, request.id);
      return this.detail(m, tenant, request.id, requester.id, true);
    });
  }
  async approvalQueue(tenant: string, userId: string, search = '', offset = 0) {
    if (search.length > 200 || !validOffset(offset))
      throw new BadRequestException('Invalid approval search or page');
    return this.run(tenant, userId, async (m) => {
      const self = await this.requester(m, tenant, userId);
      const { counts, approvals } = await pendingApprovals(m, tenant, self.id, search, offset);
      const items = [];
      for (const approval of approvals) {
        const record = await this.detail(m, tenant, approval.requestId, self.id, true);
        const entry = record.items.find((item) => item.id === approval.itemId);
        if (entry)
          items.push({
            ...record,
            requestId: record.id,
            id: approval.id,
            canDecide: true,
            items: [{ ...entry, approvals: entry.approvals.filter((a) => a.id === approval.id) }],
          });
      }
      return { items, ...counts, offset, limit: 25 };
    });
  }
  async approvalHistory(tenant: string, userId: string, status = '', offset = 0) {
    if (!['', 'approved', 'rejected'].includes(status) || !validOffset(offset))
      throw new BadRequestException('Invalid approval history filter or page');
    return this.run(tenant, userId, async (m) => {
      const self = await this.requester(m, tenant, userId);
      const where = {
        tenantId: tenant,
        approverIdentityId: self.id,
        status: status ? (status as 'approved' | 'rejected') : In(['approved', 'rejected']),
      };
      const [approvals, total] = await m.findAndCount(AccessApproval, {
        where,
        order: { decidedAt: 'DESC', id: 'DESC' },
        take: 25,
        skip: offset,
      });
      const items = [];
      for (const approval of approvals) {
        const item = await m.findOneBy(AccessRequestItem, {
          tenantId: tenant,
          id: approval.itemId,
        });
        if (!item) continue;
        const record = await this.detail(m, tenant, item.requestId, self.id, true);
        const entry = record.items.find((candidate) => candidate.id === item.id);
        if (entry)
          items.push({
            ...record,
            requestId: record.id,
            id: approval.id,
            canDecide: false,
            items: [
              {
                ...entry,
                approvals: entry.approvals.filter((candidate) => candidate.id === approval.id),
              },
            ],
          });
      }
      return { items, total, offset, limit: 25 };
    });
  }
  private async approvalContext(
    m: EntityManager,
    tenant: string,
    userId: string,
    approvalId: string,
  ) {
    const approval = await m.findOneBy(AccessApproval, { tenantId: tenant, id: approvalId });
    if (!approval) throw new NotFoundException('Approval item not found');
    const [viewer] = await m.query(
      `SELECT i.id AS "identityId", platform_is_admin(u.tenant_id,u.id) AS "isAdmin"
         FROM users u LEFT JOIN identities i ON i.tenant_id=u.tenant_id AND i.id=u.identity_id AND i.status='active'
         WHERE u.tenant_id=$1 AND u.id=$2`,
      [tenant, userId],
    );
    const assigned = !!viewer?.identityId && viewer.identityId === approval.approverIdentityId;
    if (!viewer?.isAdmin && !assigned)
      throw new ForbiddenException(
        'You do not have access to this approval item. Only its assigned approver and tenant administrators can view it.',
      );
    const item = await m.findOneBy(AccessRequestItem, { tenantId: tenant, id: approval.itemId });
    if (!item) throw new NotFoundException('Approval item not found');
    return { approval, item, viewer, assigned };
  }
  async approvalRole(tenant: string, userId: string, approvalId: string, search = '', offset = 0) {
    if (!validOffset(offset) || search.length > 200)
      throw new BadRequestException('Invalid role contents search or page');
    return this.run(tenant, userId, async (m) => {
      const { item } = await this.approvalContext(m, tenant, userId, approvalId);
      if (item.targetType !== 'role')
        throw new NotFoundException('This approval does not request a role');
      const [role] = await m.query(
        `SELECT r.id, r.name, r.description, r.kind, r.status,
        i.display_name AS "ownerName", w.name AS "ownerWorkgroupName"
        FROM roles r LEFT JOIN identities i ON i.tenant_id=r.tenant_id AND i.id=r.owner_identity_id
        LEFT JOIN workgroups w ON w.tenant_id=r.tenant_id AND w.id=r.owner_workgroup_id
        WHERE r.tenant_id=$1 AND r.id=$2`,
        [tenant, item.targetId],
      );
      if (!role) throw new NotFoundException('The requested role is no longer available');
      const cte = `WITH RECURSIVE included(id) AS (
        SELECT $2::uuid UNION SELECT ri.included_role_id FROM role_inclusions ri
        JOIN included parent ON parent.id=ri.role_id WHERE ri.tenant_id=$1
      ), contents AS (
        SELECT r.id::text AS id, 'role' AS type, r.name, r.description, r.status,
          NULL::text AS "applicationName", NULL::text AS "includedVia"
        FROM included JOIN roles r ON r.id=included.id AND r.tenant_id=$1 WHERE r.id<>$2
        UNION ALL
        SELECT ra.role_id::text || ':' || a.id::text, 'entitlement', a.name, a.description, a.status,
          app.name, r.name
        FROM included JOIN role_authorizations ra ON ra.role_id=included.id AND ra.tenant_id=$1
        JOIN roles r ON r.id=ra.role_id AND r.tenant_id=$1
        JOIN authorizations a ON a.id=ra.authorization_id AND a.tenant_id=$1
        JOIN applications app ON app.id=a.application_id AND app.tenant_id=$1
      ), matches AS (SELECT * FROM contents WHERE $3='' OR
        position(lower($3) in lower(concat_ws(' ',name,"applicationName","includedVia")))>0)`;
      const params = [tenant, item.targetId, search.trim()];
      const [count] = await m.query(`${cte} SELECT count(*)::int AS total FROM matches`, params);
      const items = await m.query(
        `${cte} SELECT * FROM matches ORDER BY type DESC, "applicationName" NULLS FIRST, name, id LIMIT 25 OFFSET $4`,
        [...params, offset],
      );
      return { role, items, total: count.total, offset, limit: 25 };
    });
  }
  async approvalDetail(tenant: string, userId: string, approvalId: string) {
    return this.run(tenant, userId, async (m) => {
      const { approval, item, viewer, assigned } = await this.approvalContext(
        m,
        tenant,
        userId,
        approvalId,
      );
      const request = await this.detail(m, tenant, item.requestId, viewer.identityId ?? '', true);
      return {
        ...request,
        requestId: request.id,
        id: approval.id,
        canDecide:
          assigned &&
          request.status === 'pending' &&
          approval.status === 'pending' &&
          item.status === 'pending' &&
          approval.stepIndex === item.currentStep,
        items: request.items
          .filter((entry) => entry.id === item.id)
          .map((entry) => ({
            ...entry,
            approvals: entry.approvals.filter((candidate) => candidate.id === approval.id),
          })),
      };
    });
  }
  async inspection(m: EntityManager, tenant: string, id: string) {
    const request = await this.detail(m, tenant, id, '', true);
    const references = request.items.flatMap((item) =>
      item.workflowSteps.flatMap((raw) => {
        const step = raw as Step;
        return (
          step.type === 'approval'
            ? step.approvers
            : step.type === 'notification'
              ? step.recipients
              : []
        ).flatMap((reference) =>
          reference.type === 'identity' && reference.identityId
            ? [reference.identityId]
            : reference.type === 'workgroup' && reference.workgroupId
              ? [reference.workgroupId]
              : [],
        );
      }),
    );
    references.push(...request.items.map((item) => item.workflowId));
    const names: { id: string; name: string }[] = references.length
      ? await m.query(
          `
      SELECT id,display_name AS name FROM identities WHERE tenant_id=$1 AND id=ANY($2::uuid[])
      UNION ALL SELECT id,name FROM workgroups WHERE tenant_id=$1 AND id=ANY($2::uuid[])
      UNION ALL SELECT id,name FROM access_workflows WHERE tenant_id=$1 AND id=ANY($2::uuid[])
    `,
          [tenant, [...new Set(references)]],
        )
      : [];
    return {
      ...request,
      referenceNames: Object.fromEntries(names.map((entry) => [entry.id, entry.name])),
    };
  }
  async detail(
    m: EntityManager,
    tenant: string,
    requestId: string,
    identityId: string,
    admin = false,
  ) {
    const request = await m.findOneBy(AccessRequest, { tenantId: tenant, id: requestId });
    if (
      !request ||
      (!admin &&
        request.requesterIdentityId !== identityId &&
        !(await m.existsBy(AccessRequestItem, { tenantId: tenant, requestId, identityId })))
    )
      throw new NotFoundException('Access request not found');
    const items = await m.find(AccessRequestItem, {
      where: {
        tenantId: tenant,
        requestId,
        ...(!admin && request.requesterIdentityId !== identityId ? { identityId } : {}),
      },
      order: { createdAt: 'ASC' },
    });
    const approvals = items.length
      ? await m.find(AccessApproval, {
          where: { tenantId: tenant, itemId: In(items.map((i) => i.id)) },
          order: { stepIndex: 'ASC', createdAt: 'ASC' },
        })
      : [];
    const identities = await m.find(Identity, {
      where: {
        tenantId: tenant,
        id: In([
          ...new Set([
            request.requesterIdentityId,
            ...items.map((i) => i.identityId),
            ...approvals.map((a) => a.approverIdentityId),
          ]),
        ]),
      },
    });
    const names = new Map(identities.map((i) => [i.id, i.displayName]));
    const emails = new Map(identities.map((i) => [i.id, i.email]));
    const roleIds = items.filter((i) => i.targetType === 'role').map((i) => i.targetId),
      authorizationIds = items
        .filter((i) => i.targetType === 'authorization')
        .map((i) => i.targetId);
    const roles = roleIds.length
      ? await m.find(Role, {
          where: { tenantId: tenant, id: In(roleIds) },
          select: { id: true, name: true },
        })
      : [];
    const authorizations = authorizationIds.length
      ? await m.find(Authorization, {
          where: { tenantId: tenant, id: In(authorizationIds) },
          select: { id: true, name: true, applicationId: true },
        })
      : [];
    const applications = authorizations.length
      ? await m.find(Application, {
          where: {
            tenantId: tenant,
            id: In([...new Set(authorizations.map((a) => a.applicationId))]),
          },
          select: { id: true, name: true },
        })
      : [];
    const targetNames = new Map([
      ...roles.map((r) => [r.id, r.name] as const),
      ...authorizations.map(
        (a) =>
          [
            a.id,
            `${applications.find((app) => app.id === a.applicationId)?.name ?? 'Application'} · ${a.name}`,
          ] as const,
      ),
    ]);
    const operations = items.length
      ? await m.find(ProvisioningOperation, {
          where: { tenantId: tenant, requestItemId: In(items.map((i) => i.id)) },
          select: {
            id: true,
            requestItemId: true,
            applicationId: true,
            status: true,
            fulfillment: true,
            error: true,
            verifiedAt: true,
            attestedAt: true,
          },
        })
      : [];
    return {
      ...request,
      requesterName: names.get(request.requesterIdentityId),
      requesterEmail: emails.get(request.requesterIdentityId),
      items: items.map((item) => ({
        ...item,
        variables: variableValues(item.formResponses ?? {}),
        fulfillment: operations.filter((o) => o.requestItemId === item.id),
        identityName: names.get(item.identityId),
        identityEmail: emails.get(item.identityId),
        targetName: targetNames.get(item.targetId),
        approvals: approvals
          .filter((a) => a.itemId === item.id)
          .map((a) => ({ ...a, approverName: names.get(a.approverIdentityId) })),
      })),
    };
  }
  async submitForm(
    tenant: string,
    userId: string,
    itemId: string,
    stepIndex: number,
    answers: FormAnswers,
  ) {
    return this.run(tenant, userId, async (m) => {
      await lockGovernance(m, tenant);
      const requester = await this.requester(m, tenant, userId);
      const preview = await m.findOneBy(AccessRequestItem, { tenantId: tenant, id: itemId });
      if (!preview) throw new NotFoundException('Form task not found');
      const request = await m.findOne(AccessRequest, {
        where: { tenantId: tenant, id: preview.requestId, requesterIdentityId: requester.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!request) throw new NotFoundException('Form task not found');
      const item = await m.findOne(AccessRequestItem, {
        where: { tenantId: tenant, id: itemId },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !item ||
        request.status !== 'pending' ||
        item.status !== 'pending' ||
        item.currentStep !== stepIndex
      )
        throw new ConflictException('This form is no longer pending');
      const step = item.workflowSteps[stepIndex] as Step;
      if (step?.type !== 'form' || item.formResponses?.[step.form.key])
        throw new ConflictException('This form is no longer pending');
      item.formResponses = {
        ...(item.formResponses ?? {}),
        [step.form.key]: {
          answers: validateAnswers(step.form, answers),
          submittedAt: new Date().toISOString(),
          submittedBy: requester.id,
        },
      };
      await m.save(AccessRequestItem, item);
      await this.advance(m, tenant, request, item, stepIndex + 1);
      return this.detail(m, tenant, request.id, requester.id);
    });
  }
  async decide(tenant: string, userId: string, approvalId: string, body: DecisionBody) {
    return this.run(tenant, userId, async (m) => {
      await lockGovernance(m, tenant);
      const approver = await this.requester(m, tenant, userId);
      const preview = await m.findOneBy(AccessApproval, { tenantId: tenant, id: approvalId });
      if (!preview || preview.approverIdentityId !== approver.id)
        throw new NotFoundException('Pending approval not found');
      const itemPreview = await m.findOneBy(AccessRequestItem, {
        tenantId: tenant,
        id: preview.itemId,
      });
      if (!itemPreview) throw new NotFoundException('Pending approval not found');
      const request = await m.findOne(AccessRequest, {
        where: { tenantId: tenant, id: itemPreview.requestId },
        lock: { mode: 'pessimistic_write' },
      });
      const item = await m.findOne(AccessRequestItem, {
        where: { tenantId: tenant, id: preview.itemId },
        lock: { mode: 'pessimistic_write' },
      });
      const approval = await m.findOne(AccessApproval, {
        where: { tenantId: tenant, id: approvalId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!approval || approval.approverIdentityId !== approver.id || approval.status !== 'pending')
        throw new NotFoundException('Pending approval not found');
      if (!item || item.status !== 'pending' || item.currentStep !== approval.stepIndex)
        throw new ConflictException('This request step is no longer pending');
      if (!request || request.status !== 'pending')
        throw new ConflictException('Request is no longer pending');
      approval.status = body.decision === 'approve' ? 'approved' : 'rejected';
      approval.comment = body.comment?.trim() || null;
      approval.decidedAt = new Date();
      await m.save(AccessApproval, approval);
      const step = item.workflowSteps[item.currentStep] as Extract<Step, { type: 'approval' }>;
      const peers = await m.find(AccessApproval, {
        where: { tenantId: tenant, itemId: item.id, stepIndex: item.currentStep },
        lock: { mode: 'pessimistic_write' },
      });
      if (step.mode === 'serial') {
        if (body.decision === 'reject') {
          await this.reject(m, tenant, request, item);
          return this.detail(m, tenant, request.id, approver.id, true);
        }
        const next = peers.find((p) => p.status === 'waiting');
        if (next) {
          next.status = 'pending';
          await m.save(AccessApproval, next);
        } else await this.advance(m, tenant, request, item, item.currentStep + 1);
      } else if (step.parallelPolicy === 'first') {
        for (const peer of peers)
          if (peer.status === 'pending') {
            peer.status = 'skipped';
            await m.save(AccessApproval, peer);
          }
        if (body.decision === 'reject') await this.reject(m, tenant, request, item);
        else await this.advance(m, tenant, request, item, item.currentStep + 1);
      } else if (body.decision === 'reject') await this.reject(m, tenant, request, item);
      else if (peers.every((p) => p.status === 'approved'))
        await this.advance(m, tenant, request, item, item.currentStep + 1);
      return this.detail(m, tenant, request.id, approver.id, true);
    });
  }
  async reject(m: EntityManager, tenant: string, request: AccessRequest, item: AccessRequestItem) {
    item.status = 'rejected';
    await m.save(AccessRequestItem, item);
    await m.update(
      AccessApproval,
      { tenantId: tenant, itemId: item.id, status: In(['pending', 'waiting']) },
      { status: 'skipped' },
    );
    await this.terminalNotification(m, tenant, request, item);
    await this.updateParent(m, tenant, request.id);
  }
  async cancel(tenant: string, userId: string, requestId: string) {
    return this.run(tenant, userId, async (m) => {
      const requester = await this.requester(m, tenant, userId);
      const request = await m.findOne(AccessRequest, {
        where: { tenantId: tenant, id: requestId, requesterIdentityId: requester.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!request) throw new NotFoundException('Access request not found');
      const items = await m.find(AccessRequestItem, {
        where: { tenantId: tenant, requestId, status: 'pending' },
      });
      if (!items.length) throw new ConflictException('Request is no longer pending');
      for (const item of items) {
        item.status = 'cancelled';
        await m.save(AccessRequestItem, item);
        await m.update(
          AccessApproval,
          { tenantId: tenant, itemId: item.id, status: In(['pending', 'waiting']) },
          { status: 'skipped' },
        );
        await this.terminalNotification(m, tenant, request, item);
      }
      await this.updateParent(m, tenant, requestId);
      return this.detail(m, tenant, requestId, requester.id, true);
    });
  }
}
