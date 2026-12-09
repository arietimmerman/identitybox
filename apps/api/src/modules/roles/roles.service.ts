import { validOffset, validSearch } from '../../platform/validation/pagination';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager, In, MoreThan, QueryFailedError } from 'typeorm';
import { entitlementAcceptsAccount, objectTypes } from '../../contracts/application-object-types';
import { defaultAccountType } from '../../contracts/provisioning-policies';
import { lockGovernance } from '../../platform/database/governance-lock';
import { validateOwner } from '../../platform/database/ownership-validation';
import { TenantContext } from '../../platform/database/tenant-context';
import { RUNTIME_VERSION } from '../../platform/transforms/core';
import { TransformService } from '../../platform/transforms/service';
import { Application } from '../applications/application.entity';
import { Authorization } from '../applications/entitlement.entities';
import { IdentityType } from '../identities/identity-configuration.entities';
import { identityFilter } from '../identities/identity-filter';
import { Identity } from '../identities/identity.entity';
import { Provisioning } from '../provisioning/provisioning.service';
import { Workgroup, WorkgroupMember } from '../workgroups/workgroup.entities';
import { RoleAssignment, RoleAuthorization, RoleInclusion } from './role-membership.entities';
import { Role } from './role.entity';
import { RoleBody } from './roles.dto';
import { Rule, validateRule } from './roles.policy';

@Injectable()
export class Roles {
  constructor(
    private readonly context: TenantContext,
    private readonly transforms: TransformService,
    private readonly provisioning: Provisioning,
  ) {}
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  async save(tenant: string, actor: string, body: RoleBody, id?: string) {
    const assignmentRule = validateRule(body.assignmentRule);
    if (!body.name.trim()) throw new BadRequestException('Role name is required');
    try {
      return await this.run(tenant, actor, async (m) => {
        await lockGovernance(m, tenant);
        if (assignmentRule?.type === 'filter')
          await identityFilter(m, tenant, assignmentRule.filter);
        // Match the hierarchy trigger's lock before reading or writing the graph.
        const before = id ? await this.accessImpact(m, tenant, id) : [];
        const role = id
          ? await m.findOneBy(Role, { tenantId: tenant, id })
          : m.create(Role, { tenantId: tenant });
        if (!role) throw new NotFoundException('Role not found');
        if (id && body.version !== role.version)
          throw new ConflictException('Role changed; reload before saving');
        await validateOwner(m, tenant, body, 'Role');
        if (body.eligibleIdentityTypes !== undefined) {
          if (body.eligibleIdentityTypes.length > 50)
            throw new BadRequestException('Too many eligible identity types');
          for (const key of body.eligibleIdentityTypes)
            if (!(await m.existsBy(IdentityType, { tenantId: tenant, key })))
              throw new BadRequestException('Unknown eligible identity type');
          role.eligibleIdentityTypes = body.eligibleIdentityTypes;
        }
        Object.assign(role, {
          name: body.name.trim(),
          description: body.description ?? null,
          kind: body.kind ?? role.kind ?? 'business',
          status: body.status ?? role.status ?? 'active',
          ownerIdentityId:
            body.ownerIdentityId === undefined && body.ownerWorkgroupId === undefined
              ? role.ownerIdentityId
              : (body.ownerIdentityId ?? null),
          ownerWorkgroupId:
            body.ownerIdentityId === undefined && body.ownerWorkgroupId === undefined
              ? role.ownerWorkgroupId
              : (body.ownerWorkgroupId ?? null),
          assignmentRule:
            body.assignmentRule === undefined ? (role.assignmentRule ?? null) : assignmentRule,
        });
        const saved = await m.save(Role, role);
        if (body.authorizationAccountTypes !== undefined && !body.authorizationIds)
          throw new BadRequestException(
            'Include the selected entitlements when configuring account types',
          );
        if (body.authorizationIds !== undefined) {
          const previousLinks = await m.find(RoleAuthorization, {
            where: { tenantId: tenant, roleId: saved.id },
          });
          const overrides =
            body.authorizationAccountTypes ??
            Object.fromEntries(
              previousLinks.map((link) => [link.authorizationId, link.accountType]),
            );
          if (
            body.authorizationAccountTypes &&
            Object.keys(overrides).some((key) => !body.authorizationIds!.includes(key))
          )
            throw new BadRequestException(
              'Account type overrides must reference selected entitlements',
            );
          const existing = body.authorizationIds.length
            ? await m.find(Authorization, {
                where: { tenantId: tenant, id: In(body.authorizationIds) },
              })
            : [];
          if (existing.length !== body.authorizationIds.length)
            throw new BadRequestException(
              'One or more authorizations were not found in this tenant',
            );
          const apps = existing.length
            ? await m.findBy(Application, {
                tenantId: tenant,
                id: In([...new Set(existing.map((item) => item.applicationId))]),
              })
            : [];
          for (const item of existing) {
            const app = apps.find((app) => app.id === item.applicationId)!;
            const type = overrides[item.id];
            if (
              !entitlementAcceptsAccount(
                app.connectorConfig,
                item.kind,
                type ?? item.provisioningAccountType ?? defaultAccountType(app.provisioningPolicy),
              )
            )
              throw new BadRequestException(
                'The role entitlement is incompatible with its receiving account type',
              );
            if (
              type != null &&
              (typeof type !== 'string' ||
                !objectTypes(
                  apps.find((app) => app.id === item.applicationId)!.connectorConfig,
                ).accounts.some((account) => account.key === type))
            )
              throw new BadRequestException(
                'Choose a configured account type for each role entitlement',
              );
          }
          await m.delete(RoleAuthorization, { tenantId: tenant, roleId: saved.id });
          if (existing.length)
            await m.insert(
              RoleAuthorization,
              existing.map((item) =>
                m.create(RoleAuthorization, {
                  tenantId: tenant,
                  roleId: saved.id,
                  authorizationId: item.id,
                  accountType: overrides[item.id] ?? null,
                }),
              ),
            );
        }
        if (body.includedRoleIds !== undefined) {
          if (
            !Array.isArray(body.includedRoleIds) ||
            new Set(body.includedRoleIds).size !== body.includedRoleIds.length
          )
            throw new BadRequestException('Included roles must be a unique list');
          if (body.includedRoleIds.includes(saved.id))
            throw new BadRequestException('A role cannot include itself');
          const included = body.includedRoleIds.length
            ? await m.find(Role, { where: { tenantId: tenant, id: In(body.includedRoleIds) } })
            : [];
          if (included.length !== body.includedRoleIds.length)
            throw new BadRequestException(
              'One or more included roles were not found in this tenant',
            );
          await m.delete(RoleInclusion, { tenantId: tenant, roleId: saved.id });
          if (included.length)
            await m.insert(
              RoleInclusion,
              included.map((item) => ({
                tenantId: tenant,
                roleId: saved.id,
                includedRoleId: item.id,
              })),
            );
        }
        const [{ invalid }] = await m.query(
          `WITH RECURSIVE ancestors(id) AS (
          SELECT $2::uuid UNION SELECT ri.role_id FROM role_inclusions ri JOIN ancestors a ON a.id=ri.included_role_id WHERE ri.tenant_id=$1
        ) SELECT EXISTS(SELECT 1 FROM ancestors a JOIN roles r ON r.tenant_id=$1 AND r.id=a.id
          JOIN identity_types t ON t.tenant_id=$1
          WHERE (r.eligible_identity_types='[]'::jsonb OR r.eligible_identity_types ? t.key)
          AND NOT role_accepts_identity_type($1,r.id,t.key)) AS invalid`,
          [tenant, saved.id],
        );
        if (invalid)
          throw new BadRequestException(
            'Included roles must support every identity type eligible for the parent role',
          );
        const [{ assigned }] = await m.query(
          "SELECT EXISTS(SELECT 1 FROM role_assignments a JOIN identities i ON i.tenant_id=a.tenant_id AND i.id=a.identity_id WHERE a.tenant_id=$1 AND a.status='active' AND a.source<>'assignment-rule' AND NOT role_accepts_identity_type($1,a.role_id,i.kind)) AS assigned",
          [tenant],
        );
        if (assigned)
          throw new BadRequestException(
            'Remove incompatible manual assignments before changing role eligibility',
          );
        if (body.eligibleIdentityTypes !== undefined)
          await m.query(
            'INSERT INTO role_assignment_tasks(tenant_id,role_id) SELECT tenant_id,id FROM roles WHERE tenant_id=$1 AND assignment_rule IS NOT NULL ON CONFLICT(tenant_id,role_id) DO UPDATE SET requested_at=now(),next_attempt_at=now(),attempts=0,last_error=NULL',
            [tenant],
          );
        // A transactional database trigger queues rule changes for the background worker.
        // Include the old graph so removals revoke access, including for parent-role members.
        const impact = [...before, ...(await this.accessImpact(m, tenant, saved.id))];
        const queued = new Set<string>();
        for (const { identity_id, application_id } of impact) {
          const key = `${identity_id}:${application_id}`;
          if (queued.has(key)) continue;
          queued.add(key);
          const app = await m.findOneBy(Application, { tenantId: tenant, id: application_id });
          const identity = await m.findOneBy(Identity, { tenantId: tenant, id: identity_id });
          if (app && identity)
            await this.provisioning.queueIn(m, tenant, app, identity, {
              type: 'role_change',
              sourceId: saved.id,
              sourceVersion: saved.version,
              reason: 'Role configuration changed',
            });
        }
        return saved;
      });
    } catch (error) {
      if (error instanceof QueryFailedError && error.driverError.code === '23514')
        throw new BadRequestException('Role nesting cannot contain a cycle');
      if (error instanceof QueryFailedError && error.driverError.code === '23505')
        throw new ConflictException('A role with this name already exists in this tenant');
      if (error instanceof QueryFailedError && error.driverError.code === '23503')
        throw new BadRequestException('Referenced record does not exist in this tenant');
      throw error;
    }
  }
  private accessImpact(
    m: EntityManager,
    tenant: string,
    id: string,
  ): Promise<{ identity_id: string; application_id: string }[]> {
    return m.query(
      `WITH RECURSIVE ancestors(id) AS (
      SELECT $2::uuid UNION SELECT ri.role_id FROM role_inclusions ri JOIN ancestors a ON a.id=ri.included_role_id WHERE ri.tenant_id=$1
    ), descendants(id) AS (
      SELECT $2::uuid UNION SELECT ri.included_role_id FROM role_inclusions ri JOIN descendants d ON d.id=ri.role_id WHERE ri.tenant_id=$1
    ) SELECT DISTINCT assignments.identity_id, auth.application_id
      FROM role_assignments assignments JOIN ancestors ON ancestors.id=assignments.role_id
      CROSS JOIN descendants JOIN role_authorizations ra ON ra.role_id=descendants.id AND ra.tenant_id=$1
      JOIN authorizations auth ON auth.id=ra.authorization_id AND auth.tenant_id=$1
      WHERE assignments.tenant_id=$1 AND assignments.status='active' AND assignments.valid_from<=now()
      AND (assignments.valid_until IS NULL OR assignments.valid_until>now())`,
      [tenant, id],
    );
  }
  async reconcile(
    m: EntityManager,
    tenant: string,
    role: Role,
    actor = 'system:role-rule',
    queue = true,
  ) {
    await lockGovernance(m, tenant);
    const rule = role.assignmentRule as Rule | null;
    const selection =
      role.status === 'active' && rule?.type === 'filter'
        ? await identityFilter(m, tenant, rule.filter)
        : undefined;
    let after: string | undefined;
    for (;;) {
      const identities = await m.find(Identity, {
        where: { tenantId: tenant, ...(after ? { id: MoreThan(after) } : {}) },
        order: { id: 'ASC' },
        take: 100,
      });
      if (!identities.length) return;
      await this.reconcileBatch(m, tenant, role, identities, actor, queue, selection);
      if (identities.length < 100) return;
      after = identities[identities.length - 1].id;
    }
  }
  private async reconcileBatch(
    m: EntityManager,
    tenant: string,
    role: Role,
    identities: Identity[],
    actor: string,
    queue: boolean,
    selection: Awaited<ReturnType<typeof identityFilter>> | undefined,
  ) {
    const active = new Set<string>();
    if (role.assignmentRule && role.status === 'active') {
      const rule = role.assignmentRule as Rule;
      if (selection) {
        const rows: { id: string }[] = await m.query(
          `SELECT selected.id FROM (${selection.countSql}) selected JOIN identities i ON i.id=selected.id AND i.tenant_id=$1 WHERE i.status='active' AND selected.id=ANY($${selection.params.length + 1}::uuid[])`,
          [...selection.params, identities.map((identity) => identity.id)],
        );
        for (const row of rows) active.add(row.id);
      } else if (rule.type === 'javascript') {
        // Keep JavaScript inside the isolated runner, but send identities in batches
        // instead of starting one sandbox request per identity.
        const mapping = [
          {
            target: 'matches',
            sourcePath: ['identity'],
            missing: 'error' as const,
            transforms: [
              {
                op: 'javascript' as const,
                code: `const identity = value; ${rule.code}`,
                runtime: RUNTIME_VERSION,
              },
            ],
          },
        ];
        for (let start = 0; start < identities.length; start += 100) {
          const batch = identities.slice(start, start + 100);
          const result = await this.transforms.evaluateBatch(
            tenant,
            actor,
            batch.map((identity) => ({
              id: identity.id,
              attributes: {
                identity: {
                  id: identity.id,
                  displayName: identity.displayName,
                  email: identity.email,
                  kind: identity.kind,
                  status: identity.status,
                  source: identity.source,
                  externalId: identity.externalId,
                  managerId: identity.managerId,
                  attributes: identity.attributes,
                },
              },
            })),
            mapping,
          );
          for (const identity of batch)
            if (identity.status === 'active' && result[identity.id]?.matches === true)
              active.add(identity.id);
        }
      }
    }
    if (active.size) {
      const eligible: { id: string }[] = await m.query(
        'SELECT id FROM identities WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND role_accepts_identity_type($1,$3,kind)',
        [tenant, [...active], role.id],
      );
      const ids = new Set(eligible.map((i) => i.id));
      for (const id of active) if (!ids.has(id)) active.delete(id);
    }
    const assignments = await m.find(RoleAssignment, {
      where: {
        tenantId: tenant,
        roleId: role.id,
        status: 'active',
        identityId: In(identities.map((identity) => identity.id)),
      },
    });
    const affected = new Set<string>();
    const changedAssignments = new Map<string, string[]>();
    for (const assignment of assignments) {
      if (assignment.source === 'assignment-rule' && !active.has(assignment.identityId)) {
        assignment.status = 'revoked';
        assignment.reason = 'No longer matches role assignment rule';
        affected.add(assignment.identityId);
        await m.save(RoleAssignment, assignment);
        changedAssignments.set(assignment.identityId, [
          ...(changedAssignments.get(assignment.identityId) ?? []),
          assignment.id,
        ]);
      }
      if (assignment.source === 'assignment-rule') active.delete(assignment.identityId);
    }
    for (const identityId of active) {
      const assignment = await m.save(
        RoleAssignment,
        m.create(RoleAssignment, {
          tenantId: tenant,
          roleId: role.id,
          identityId,
          source: 'assignment-rule',
          reason: 'Matched role assignment rule',
        }),
      );
      changedAssignments.set(identityId, [
        ...(changedAssignments.get(identityId) ?? []),
        assignment.id,
      ]);
      affected.add(identityId);
    }
    if (queue && affected.size) {
      const links = await m.query(
        `WITH RECURSIVE role_set(id) AS (SELECT $2::uuid UNION SELECT ri.included_role_id FROM role_inclusions ri JOIN role_set rs ON rs.id=ri.role_id WHERE ri.tenant_id=$1)
        SELECT DISTINCT a.application_id FROM role_authorizations ra JOIN role_set rs ON rs.id=ra.role_id JOIN authorizations a ON a.tenant_id=ra.tenant_id AND a.id=ra.authorization_id WHERE ra.tenant_id=$1`,
        [tenant, role.id],
      );
      for (const { application_id } of links) {
        const app = await m.findOneBy(Application, { tenantId: tenant, id: application_id });
        if (!app) continue;
        const identities = await m.find(Identity, {
          where: { tenantId: tenant, id: In([...affected]) },
        });
        for (const identity of identities)
          await this.provisioning.queueIn(m, tenant, app, identity, {
            type: 'automatic_role_assignment',
            sourceId: role.id,
            sourceVersion: role.version,
            assignmentIds: changedAssignments.get(identity.id) ?? [],
            reason: 'Role assignment rule changed intended access',
          });
      }
    }
  }
  detail(tenant: string, actor: string, id: string, includeMembers = true) {
    return this.run(tenant, actor, async (m) => {
      const role = await m.findOneBy(Role, { tenantId: tenant, id });
      if (!role) throw new NotFoundException('Role not found');
      const inclusions = await m.find(RoleInclusion, { where: { tenantId: tenant, roleId: id } });
      const includedRoles = inclusions.length
        ? await m.find(Role, {
            where: { tenantId: tenant, id: In(inclusions.map((link) => link.includedRoleId)) },
            order: { name: 'ASC' },
          })
        : [];
      const links = await m.find(RoleAuthorization, { where: { tenantId: tenant, roleId: id } });
      const authorizations = links.length
        ? await m.find(Authorization, {
            where: { tenantId: tenant, id: In(links.map((link) => link.authorizationId)) },
          })
        : [];
      const applications = authorizations.length
        ? await m.find(Application, {
            where: {
              tenantId: tenant,
              id: In([...new Set(authorizations.map((item) => item.applicationId))]),
            },
            select: { id: true, name: true },
          })
        : [];
      const assignments = includeMembers
        ? await m
            .createQueryBuilder(RoleAssignment, 'assignment')
            .where(
              "assignment.tenant_id=:tenant AND assignment.role_id=:id AND assignment.status='active' AND assignment.valid_from<=now() AND (assignment.valid_until IS NULL OR assignment.valid_until>now())",
              { tenant, id },
            )
            .orderBy('assignment.created_at', 'DESC')
            .getMany()
        : [];
      const members = assignments.length
        ? await m.find(Identity, {
            where: {
              tenantId: tenant,
              id: In([...new Set(assignments.map((item) => item.identityId))]),
            },
            order: { displayName: 'ASC' },
          })
        : [];
      const identities = new Map(members.map((identity) => [identity.id, identity]));
      const appById = new Map(applications.map((application) => [application.id, application]));
      const ownerWorkgroup = role.ownerWorkgroupId
        ? await m.findOneBy(Workgroup, { tenantId: tenant, id: role.ownerWorkgroupId })
        : null;
      const ownerMemberCount = ownerWorkgroup
        ? await m.countBy(WorkgroupMember, { tenantId: tenant, workgroupId: ownerWorkgroup.id })
        : 0;
      const [counts] = await m.query(
        `SELECT count(DISTINCT identity_id)::int AS total FROM role_assignments WHERE tenant_id=$1 AND role_id=$2 AND status='active' AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now())`,
        [tenant, id],
      );
      return {
        ...role,
        includedRoles,
        matchingIdentityCount: counts.total as number,
        ownerWorkgroup: ownerWorkgroup
          ? { ...ownerWorkgroup, memberCount: ownerMemberCount }
          : null,
        members: assignments
          .map((assignment) => ({
            ...assignment,
            identity: identities.get(assignment.identityId) ?? null,
          }))
          .filter((item) => item.identity),
        authorizations: authorizations.map((item) => ({
          ...item,
          accountType: links.find((link) => link.authorizationId === item.id)?.accountType ?? null,
          application: appById.get(item.applicationId) ?? null,
        })),
      };
    });
  }
  async directory(tenant: string, actor: string, search = '', offset = 0, excludeId?: string) {
    if (
      !validSearch(search) ||
      !validOffset(offset, 10000000) ||
      (excludeId !== undefined &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          excludeId,
        ))
    )
      throw new BadRequestException('Invalid role search or page');
    const term = search.trim().replace(/[!%_]/g, '!$&');
    return this.run(tenant, actor, async (m) => {
      const query = m
        .createQueryBuilder(Role, 'role')
        .where('role.tenant_id = :tenant', { tenant });
      if (term)
        query.andWhere(
          "(role.name ILIKE :search ESCAPE '!' OR role.description ILIKE :search ESCAPE '!')",
          { search: `%${term}%` },
        );
      if (excludeId) query.andWhere('role.id <> :excludeId', { excludeId });
      const total = await query.getCount();
      const { entities, raw } = await query
        .addSelect(
          (sub) =>
            sub
              .select('COUNT(*)::int')
              .from(RoleAuthorization, 'link')
              .where('link.tenant_id = :tenant AND link.role_id = role.id'),
          'authorization_count',
        )
        .addSelect(
          (sub) =>
            sub
              .select('COUNT(*)::int')
              .from(RoleInclusion, 'link')
              .where('link.tenant_id = :tenant AND link.role_id = role.id'),
          'included_role_count',
        )
        .addSelect(
          (sub) =>
            sub
              .select('COUNT(DISTINCT assignment.identity_id)::int')
              .from(RoleAssignment, 'assignment')
              .where(
                "assignment.tenant_id = :tenant AND assignment.role_id = role.id AND assignment.status='active' AND assignment.valid_from<=now() AND (assignment.valid_until IS NULL OR assignment.valid_until>now())",
              ),
          'matching_identity_count',
        )
        .orderBy('lower(role.name)', 'ASC')
        .addOrderBy('role.id', 'ASC')
        .skip(offset)
        .take(50)
        .getRawAndEntities();
      return {
        items: entities.map((role, index) => ({
          ...role,
          authorizationCount: Number(raw[index].authorization_count),
          includedRoleCount: Number(raw[index].included_role_count),
          matchingIdentityCount: Number(raw[index].matching_identity_count),
        })),
        total,
        offset,
        limit: 50,
      };
    });
  }
  async memberPage(tenant: string, actor: string, id: string, search = '', offset = 0) {
    if (!validSearch(search) || !validOffset(offset, 10000000))
      throw new BadRequestException('Invalid member search or offset');
    const term = search.trim().replace(/[!%_]/g, '!$&');
    return this.run(tenant, actor, async (m) => {
      if (!(await m.existsBy(Role, { tenantId: tenant, id })))
        throw new NotFoundException('Role not found');
      const [page] = await m.query(
        `WITH current_assignments AS (
        SELECT a.id, a.identity_id, a.source, a.reason, a.valid_from, a.valid_until, i.display_name, i.email
        FROM role_assignments a JOIN identities i ON i.tenant_id=a.tenant_id AND i.id=a.identity_id
        WHERE a.tenant_id=$1 AND a.role_id=$2 AND a.status='active' AND a.valid_from<=now() AND (a.valid_until IS NULL OR a.valid_until>now())
      ), matching AS (
        SELECT * FROM current_assignments WHERE $3='' OR display_name ILIKE $4 ESCAPE '!' OR email ILIKE $4 ESCAPE '!'
      ), page AS (
        SELECT id, json_build_object('id',identity_id,'displayName',display_name,'email',email) AS identity, source, reason, valid_from AS "validFrom", valid_until AS "validUntil", display_name
        FROM matching ORDER BY lower(display_name), identity_id, valid_from DESC, id LIMIT 50 OFFSET $5
      )
      SELECT (SELECT count(*)::int FROM matching) AS total,
        (SELECT count(DISTINCT identity_id)::int FROM matching) AS "identityCount",
        (SELECT count(DISTINCT identity_id)::int FROM current_assignments) AS "roleIdentityCount",
        COALESCE((SELECT json_agg(json_build_object('id',p.id,'identity',p.identity,'source',p.source,'reason',p.reason,'validFrom',p."validFrom",'validUntil',p."validUntil") ORDER BY lower(p.display_name),p.identity->>'id',p."validFrom" DESC,p.id) FROM page p), '[]'::json) AS items`,
        [tenant, id, term, `%${term}%`, offset],
      );
      return { ...page, offset, limit: 50 } as {
        items: {
          id: string;
          identity: { id: string; displayName: string; email: string | null };
          source: string;
          reason: string | null;
          validFrom: string;
          validUntil: string | null;
        }[];
        total: number;
        identityCount: number;
        roleIdentityCount: number;
        offset: number;
        limit: number;
      };
    });
  }
  async refreshAutomatic(tenant: string, actor: string) {
    return this.run(tenant, actor, (m) => this.refreshAutomaticIn(m, tenant, actor));
  }
  async javascriptMatches(
    tenant: string,
    actor: string,
    identity: Identity,
    rule: Extract<Rule, { type: 'javascript' }>,
  ) {
    const result = await this.transforms.evaluate(
      tenant,
      actor,
      {
        identity: {
          id: identity.id,
          displayName: identity.displayName,
          email: identity.email,
          kind: identity.kind,
          status: identity.status,
          source: identity.source,
          externalId: identity.externalId,
          managerId: identity.managerId,
          attributes: identity.attributes,
        },
      },
      [
        {
          target: 'matches',
          sourcePath: ['identity'],
          missing: 'error',
          transforms: [
            {
              op: 'javascript',
              code: `const identity = value; ${rule.code}`,
              runtime: RUNTIME_VERSION,
            },
          ],
        },
      ],
    );
    return result.mapped.matches === true;
  }
  async refreshAutomaticIn(m: EntityManager, tenant: string, actor = 'system:role-rule') {
    await m.query(
      `INSERT INTO role_assignment_tasks(tenant_id,role_id)
      SELECT tenant_id,id FROM roles WHERE tenant_id=$1 AND assignment_rule IS NOT NULL ORDER BY id
      ON CONFLICT(tenant_id,role_id) DO UPDATE SET requested_at=now(),next_attempt_at=now(),attempts=0,last_error=NULL`,
      [tenant],
    );
  }
}
