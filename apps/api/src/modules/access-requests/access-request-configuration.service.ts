import { validSearch } from '../../platform/validation/pagination';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { targetReference } from '../../contracts/access-target';
import { TenantContext } from '../../platform/database/tenant-context';
import { Authorization } from '../applications/entitlement.entities';
import { Role } from '../roles/role.entity';
import { Workgroup } from '../workgroups/workgroup.entities';
import {
  AccessRequestPolicy,
  AccessWorkflow,
  AccessWorkflowBinding,
} from './access-request.entities';
import { BindingsBody, PolicyBody, WorkflowBody } from './access-requests.dto';
import { isUuid, validatePolicy, validSteps } from './access-requests.policy';
import { recipientFilterSelections } from './recipient-options';

@Injectable()
export class AccessRequestConfiguration {
  constructor(private readonly context: TenantContext) {}
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  async policySave(tenant: string, actor: string, body: PolicyBody) {
    const delegation = validatePolicy(body);
    return this.run(tenant, actor, async (m) => {
      await recipientFilterSelections(m, tenant, delegation);
      let policy = await m.findOne(AccessRequestPolicy, {
        where: { tenantId: tenant },
        lock: { mode: 'pessimistic_write' },
      });
      if (policy && body.version !== undefined && policy.version !== body.version)
        throw new ConflictException('Policy changed; reload before saving');
      if (!policy) policy = m.create(AccessRequestPolicy, { tenantId: tenant });
      policy.allowSelf = body.allowSelf;
      policy.delegation = delegation;
      return m.save(AccessRequestPolicy, policy);
    });
  }
  async workflowSave(tenant: string, actor: string, body: WorkflowBody, id?: string) {
    const steps = validSteps(body.steps);
    return this.run(tenant, actor, async (m) => {
      for (const step of steps) {
        const people =
          step.type === 'approval'
            ? step.approvers
            : step.type === 'notification'
              ? step.recipients
              : [];
        for (const person of people)
          if (
            person.type === 'workgroup' &&
            !(await m.existsBy(Workgroup, { tenantId: tenant, id: person.workgroupId! }))
          )
            throw new BadRequestException('Workflow workgroup not found');
      }
      let workflow = id
        ? await m.findOne(AccessWorkflow, {
            where: { tenantId: tenant, id },
            lock: { mode: 'pessimistic_write' },
          })
        : m.create(AccessWorkflow, { tenantId: tenant });
      if (!workflow) throw new NotFoundException('Workflow not found');
      if (id && workflow.version !== body.version)
        throw new ConflictException('Workflow changed; reload before saving');
      workflow.name = body.name.trim();
      workflow.steps = steps;
      workflow.active = body.active ?? true;
      return m.save(AccessWorkflow, workflow);
    });
  }
  async bindingsPage(tenant: string, actor: string, query: Record<string, string>) {
    const type = query.type ?? 'authorization',
      availability = query.availability ?? 'all';
    const search = query.search ?? '',
      application = query.application ?? '',
      action = query.action ?? 'grant';
    if (!['grant', 'remove'].includes(action))
      throw new BadRequestException('Invalid catalog action');
    if (
      !['role', 'authorization'].includes(type) ||
      !['all', 'requestable', 'not-requestable', 'inactive-workflow'].includes(availability) ||
      !validSearch(search) ||
      typeof application !== 'string' ||
      application.length > 200
    )
      throw new BadRequestException('Invalid catalog filters');
    const targetId = query.targetId ?? '';
    if (targetId && !isUuid(targetId)) throw new BadRequestException('Invalid catalog target');
    const signature = JSON.stringify([type, availability, search, application, action, targetId]);
    let cursor: { name: string; id: string; signature: string } | undefined;
    if (query.cursor) {
      try {
        if (typeof query.cursor !== 'string' || query.cursor.length > 4000) throw new Error();
        cursor = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8'));
        if (
          !cursor ||
          typeof cursor.name !== 'string' ||
          !isUuid(cursor.id) ||
          cursor.signature !== signature
        )
          throw new Error();
      } catch {
        throw new BadRequestException('Invalid catalog cursor');
      }
    }
    return this.run(tenant, actor, async (m) => {
      const params: unknown[] = [tenant];
      const bind = (value: unknown) => {
        params.push(value);
        return `$${params.length}`;
      };
      const prefix = (value: string) =>
        value
          .trim()
          .toLowerCase()
          .replace(/[!%_]/g, (value) => `!${value}`) + '%';
      const where =
        action === 'grant' && !targetId
          ? ['t.tenant_id=$1', "t.status='active'"]
          : ['t.tenant_id=$1'];
      if (targetId) where.push(`t.id=${bind(targetId)}::uuid`);
      if (search.trim())
        where.push(`lower(t.name) COLLATE "C" LIKE ${bind(prefix(search))} ESCAPE '!'`);
      if (type === 'authorization' && application.trim())
        where.push(`lower(a.name) COLLATE "C" LIKE ${bind(prefix(application))} ESCAPE '!'`);
      if (availability === 'requestable') where.push('w.active=true');
      if (availability === 'not-requestable') where.push('(w.id IS NULL OR w.active=false)');
      if (availability === 'inactive-workflow') where.push('w.active=false');
      if (cursor)
        where.push(
          `(lower(t.name) COLLATE "C",t.id) > (${bind(cursor.name)} COLLATE "C",${bind(cursor.id)}::uuid)`,
        );
      const rows = await m.query(
        `SELECT t.id,t.name,t.description,lower(t.name) AS "sortName",'${type}' AS "targetType",
        ${type === 'authorization' ? 'a.name' : 'NULL::text'} AS "application",b.workflow_id AS "workflowId",w.name AS "workflowName",COALESCE(w.active,false) AS "requestable"
        FROM ${type === 'role' ? 'roles' : 'authorizations'} t
        ${type === 'authorization' ? 'JOIN applications a ON a.tenant_id=t.tenant_id AND a.id=t.application_id' : ''}
        LEFT JOIN access_workflow_bindings b ON b.tenant_id=t.tenant_id AND b.${type === 'role' ? 'target_role_id' : 'target_authorization_id'}=t.id AND b.action='${action}'
        LEFT JOIN access_workflows w ON w.tenant_id=b.tenant_id AND w.id=b.workflow_id
        WHERE ${where.join(' AND ')} ORDER BY lower(t.name) COLLATE "C",t.id LIMIT 51`,
        params,
      );
      const items = rows.slice(0, 50),
        last = items[items.length - 1];
      return {
        items,
        nextCursor:
          rows.length > 50
            ? Buffer.from(JSON.stringify({ name: last.sortName, id: last.id, signature })).toString(
                'base64url',
              )
            : null,
      };
    });
  }
  async bindingsSave(tenant: string, actor: string, body: BindingsBody) {
    return this.run(tenant, actor, async (m) => {
      if (!Array.isArray(body.bindings) || !body.bindings.length || body.bindings.length > 100)
        throw new BadRequestException('Select between 1 and 100 items');
      const action = body.action ?? 'grant';
      if (!['grant', 'remove'].includes(action))
        throw new BadRequestException('Invalid binding action');
      const keys = new Set<string>();
      for (const binding of body.bindings) {
        if (
          !binding ||
          !['role', 'authorization'].includes(binding.targetType) ||
          !isUuid(binding.targetId) ||
          (binding.workflowId !== null && !isUuid(binding.workflowId))
        )
          throw new BadRequestException('Invalid workflow binding');
        const key = `${binding.targetType}:${binding.targetId}`;
        if (keys.has(key)) throw new BadRequestException('Duplicate workflow binding');
        keys.add(key);
        if (
          binding.workflowId &&
          !(await m.existsBy(AccessWorkflow, {
            tenantId: tenant,
            id: binding.workflowId,
            active: true,
          }))
        )
          throw new BadRequestException('Workflow not found or inactive');
        const exists =
          binding.targetType === 'role'
            ? await m.existsBy(Role, { tenantId: tenant, id: binding.targetId })
            : await m.existsBy(Authorization, { tenantId: tenant, id: binding.targetId });
        if (!exists) throw new BadRequestException('Access target not found');
      }
      // Update only explicitly submitted targets. Other pages and filters are untouched.
      // Stable ordering avoids deadlocks when administrators edit overlapping selections.
      for (const binding of [...body.bindings].sort((a, b) =>
        `${a.targetType}:${a.targetId}`.localeCompare(`${b.targetType}:${b.targetId}`),
      )) {
        if (binding.workflowId === null) {
          await m.delete(AccessWorkflowBinding, {
            tenantId: tenant,
            ...targetReference(binding),
            action,
          });
        } else {
          await m.query(
            `INSERT INTO access_workflow_bindings(tenant_id,target_role_id,target_authorization_id,workflow_id,action) VALUES($1,CASE WHEN $2='role' THEN $3::uuid END,CASE WHEN $2='authorization' THEN $3::uuid END,$4,$5)
            ON CONFLICT(tenant_id,target_role_id,target_authorization_id,action) DO UPDATE SET workflow_id=EXCLUDED.workflow_id,updated_at=now(),version=access_workflow_bindings.version+1`,
            [tenant, binding.targetType, binding.targetId, binding.workflowId, action],
          );
        }
      }
      return { updated: body.bindings.length };
    });
  }
}
