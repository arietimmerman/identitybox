import { identityFilter, parseIdentityFilter } from './identity-filter';
import {
  ConflictException,
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Brackets, In } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { Account, AccountAuthorization } from '../applications/account.entities';
import { Application } from '../applications/application.entity';
import { Authorization } from '../applications/entitlement.entities';
import { ProvisioningOperation } from '../provisioning/provisioning-operation.entity';
import type {
  IdentityAccessQuery,
  IdentityAttributeValuesQuery,
  IdentityQuery,
  IdentityWriteBody,
} from '../../contracts/identities';
import { IdentityAttributeDefinition, IdentityType } from './identity-configuration.entities';
import { Identity } from './identity.entity';

import { validateIdentityAttributes } from './identity-attributes';
import { validateIdentityOwnership } from './identity-ownership';
import { identityAccessQuery } from './identity-access.query';

@Injectable()
export class Identities {
  constructor(private readonly context: TenantContext) {}
  save(tenant: string, actor: string, body: IdentityWriteBody, id?: string) {
    return this.context.run(
      tenant,
      randomUUID(),
      async (m) => {
        const existing = id
          ? await m.findOne(Identity, {
              where: { tenantId: tenant, id },
              lock: { mode: 'pessimistic_write' },
            })
          : undefined;
        if (id && !existing) throw new NotFoundException('Identity not found');
        if (existing && existing.version !== body.version)
          throw new ConflictException('Identity changed; reload before saving');
        const changes = Object.fromEntries(
          Object.entries(body).filter(([key, value]) => key !== 'version' && value !== undefined),
        );
        const value = m.create(Identity, {
          kind: 'human',
          status: 'active',
          attributes: {},
          ...existing,
          ...changes,
          tenantId: tenant,
        });
        if (!value.displayName?.trim())
          throw new BadRequestException('displayName must not be empty');
        const type = await m.findOneBy(IdentityType, { tenantId: tenant, key: value.kind });
        if (!type) throw new BadRequestException('Unknown identity type');
        if (!type.statuses.includes(value.status))
          throw new BadRequestException('Invalid identity lifecycle status');
        validateIdentityAttributes(
          value.attributes,
          await m.findBy(IdentityAttributeDefinition, {
            tenantId: tenant,
            identityType: value.kind,
          }),
        );
        if (existing && existing.kind !== value.kind && type.category !== 'person') {
          const [{ dependent }] = await m.query(
            'SELECT EXISTS(SELECT 1 FROM identities WHERE tenant_id=$1 AND (manager_id=$2 OR owner_identity_id=$2)) AS dependent',
            [tenant, value.id],
          );
          if (dependent)
            throw new BadRequestException(
              'Reassign dependent managers and owners before changing identity category',
            );
        }
        await validateIdentityOwnership(m, tenant, value, type);
        return m.save(Identity, value);
      },
      actor,
    );
  }
  ownershipTasks(tenant: string, actor: string, query: IdentityQuery) {
    return this.context.run(
      tenant,
      randomUUID(),
      async (m) => {
        const [result] = await m.query(
          `WITH tasks AS (
        SELECT t.id,t.identity_id AS "identityId",i.display_name AS "identityName",o.display_name AS "previousOwner",t.created_at AS "createdAt",(t.created_at<now()-interval '7 days') AS escalated
        FROM identity_ownership_tasks t JOIN identities i ON i.tenant_id=t.tenant_id AND i.id=t.identity_id
        JOIN identities o ON o.tenant_id=t.tenant_id AND o.id=t.previous_owner_id
        WHERE t.tenant_id=$1 AND t.status='pending' AND ($2='' OR i.display_name ILIKE $3 ESCAPE '!')
      ), page AS (SELECT * FROM tasks ORDER BY "createdAt",id OFFSET $4 LIMIT $5)
      SELECT (SELECT count(*)::int FROM tasks) AS total,COALESCE((SELECT json_agg(p) FROM page p),'[]'::json) AS items`,
          [
            tenant,
            query.search ?? '',
            `%${(query.search ?? '').replace(/[!%_]/g, '!$&')}%`,
            query.offset,
            query.limit,
          ],
        );
        return result;
      },
      actor,
    );
  }
  list(tenantId: string, actor: string, filters: IdentityQuery) {
    return this.context.run(
      tenantId,
      randomUUID(),
      async (m) => {
        const query = m
          .createQueryBuilder(Identity, 'identity')
          .where('identity.tenantId = :tenantId', { tenantId });
        for (const field of ['ownerIdentityId', 'ownerWorkgroupId'] as const)
          if (filters[field])
            query.andWhere(`identity.${field} = :${field}`, { [field]: filters[field] });
        if (filters.category)
          query.andWhere(
            'EXISTS(SELECT 1 FROM identity_types t WHERE t.tenant_id=identity.tenant_id AND t.key=identity.kind AND t.category=:category)',
            { category: filters.category },
          );
        if (filters.ownership === 'missing')
          query.andWhere(
            "identity.owner_identity_id IS NULL AND identity.owner_workgroup_id IS NULL AND EXISTS(SELECT 1 FROM identity_types t WHERE t.tenant_id=identity.tenant_id AND t.key=identity.kind AND t.category<>'person')",
          );
        if (filters.ownership === 'inactive')
          query.andWhere(
            "EXISTS(SELECT 1 FROM identities owner WHERE owner.tenant_id=identity.tenant_id AND owner.id=identity.owner_identity_id AND owner.status<>'active')",
          );
        if (filters.filter) {
          const selection = await identityFilter(m, tenantId, parseIdentityFilter(filters.filter));
          const parameters = Object.fromEntries(
            selection.params.map((v, i) => [`selection${i + 1}`, v]),
          );
          query.andWhere(
            `identity.id IN (${selection.countSql.replace(/\$(\d+)/g, ':selection$1')})`,
            parameters,
          );
        }
        if (filters.search?.trim()) {
          const search = `%${filters.search.trim().replace(/[\\%_]/g, '\\$&')}%`;
          query.andWhere(
            new Brackets((q) => {
              q.where('identity.displayName ILIKE :search', { search })
                .orWhere('identity.email ILIKE :search')
                .orWhere('identity.externalId ILIKE :search')
                .orWhere('CAST(identity.attributes AS text) ILIKE :search');
            }),
          );
        }
        for (const field of ['kind', 'status', 'source'] as const) {
          if (filters[field])
            query.andWhere(`identity.${field} = :${field}`, { [field]: filters[field] });
        }
        const accounts = m
          .createQueryBuilder(Account, 'account')
          .select('1')
          .where('account.tenantId = :tenantId')
          .andWhere('account.identityId = identity.id');
        if (filters.hasAccounts)
          query.andWhere(
            `${filters.hasAccounts === 'no' ? 'NOT ' : ''}EXISTS (${accounts.getQuery()})`,
          );
        if (filters.applicationId) {
          accounts.andWhere('account.applicationId = :applicationId');
          query.andWhere(`EXISTS (${accounts.getQuery()})`, {
            applicationId: filters.applicationId,
          });
        }
        const sort =
          {
            displayName: 'identity.displayName',
            email: 'identity.email',
            createdAt: 'identity.createdAt',
          }[filters.sort] ?? 'identity.displayName';
        const [items, total] = await query
          .orderBy(sort, filters.direction)
          .addOrderBy('identity.id', 'ASC')
          .skip(filters.offset)
          .take(filters.limit)
          .getManyAndCount();
        return { items, total, offset: filters.offset, limit: filters.limit };
      },
      actor,
    );
  }
  options(tenantId: string, actor: string) {
    return this.context.run(
      tenantId,
      randomUUID(),
      async (m) => ({
        types: await m.find(IdentityType, { where: { tenantId }, order: { displayName: 'ASC' } }),
        applications: await m.find(Application, {
          where: { tenantId },
          select: { id: true, name: true },
          order: { name: 'ASC' },
        }),
        sources: (
          await m
            .createQueryBuilder(Identity, 'identity')
            .select('identity.source', 'source')
            .distinct(true)
            .where('identity.tenantId = :tenantId', { tenantId })
            .andWhere('identity.source IS NOT NULL')
            .orderBy('identity.source')
            .getRawMany<{ source: string }>()
        ).map((row) => row.source),
      }),
      actor,
    );
  }
  attributeValues(tenantId: string, actor: string, query: IdentityAttributeValuesQuery) {
    // Column names come only from this allowlist; customer keys remain SQL parameters.
    const columns: Record<string, string> = {
      id: 'id',
      displayName: 'display_name',
      email: 'email',
      kind: 'kind',
      status: 'status',
      managerId: 'manager_id',
      source: 'source',
      externalId: 'external_id',
    };
    const column = Object.hasOwn(columns, query.attribute) ? columns[query.attribute] : undefined;
    const key = query.attribute.startsWith('attributes.') ? query.attribute.slice(11) : undefined;
    if (!column && !key) throw new BadRequestException('Unknown identity attribute');
    return this.context.run(
      tenantId,
      randomUUID(),
      async (m) => {
        let known: string[] = [];
        if (query.attribute === 'kind' || query.attribute === 'status') {
          const types = await m.find(IdentityType, { where: { tenantId } });
          known = types.flatMap((type) =>
            query.attribute === 'kind' ? [type.key] : type.statuses,
          );
        } else if (key) {
          const definitions = await m.find(IdentityAttributeDefinition, {
            where: { tenantId, key },
          });
          if (!definitions.length) throw new BadRequestException('Unknown identity attribute');
          if (definitions.some((definition) => definition.dataType === 'boolean'))
            known = ['true', 'false'];
        }
        const search = `%${(query.search ?? '').replace(/[\\%_]/g, '\\$&')}%`;
        const expression = column ? `to_jsonb(i.${column})` : 'i.attributes -> $2::text';
        // Flatten multi-valued attributes, exclude objects/nulls, and cap results in PostgreSQL.
        const rows: { value: string }[] = await m.query(
          `
        WITH observed AS (
          SELECT ${expression} AS value FROM identities i WHERE i.tenant_id = $1
        ), scalar_values AS (
          SELECT item #>> '{}' AS value FROM observed
          CROSS JOIN LATERAL jsonb_array_elements(
            CASE WHEN jsonb_typeof(value) = 'array' THEN value ELSE jsonb_build_array(value) END
          ) AS item
          WHERE jsonb_typeof(item) IN ('string', 'number', 'boolean')
        )
        SELECT DISTINCT value FROM (
          SELECT value FROM scalar_values UNION ALL SELECT unnest($${column ? 2 : 3}::text[]) AS value
        ) suggestions
        WHERE value <> '' AND value ILIKE $${column ? 3 : 4}
        ORDER BY value LIMIT 50
      `,
          column ? [tenantId, known, search] : [tenantId, key, known, search],
        );
        return { items: rows.map((row) => row.value) };
      },
      actor,
    );
  }
  access(tenantId: string, actor: string, id: string, query: IdentityAccessQuery) {
    return this.context.run(
      tenantId,
      randomUUID(),
      async (m) => {
        if (!(await m.existsBy(Identity, { tenantId, id })))
          throw new NotFoundException('Identity not found');
        const search = query.search.trim();
        const [result] = await m.query(identityAccessQuery, [
          tenantId,
          id,
          query.view,
          search,
          `%${search.replace(/[!%_]/g, '!$&')}%`,
          query.state,
          query.limit,
          query.offset,
          query.roleId ?? null,
        ]);
        return { ...result, offset: query.offset, limit: query.limit };
      },
      actor,
    );
  }
  detail(tenantId: string, actor: string, id: string) {
    return this.context.run(
      tenantId,
      randomUUID(),
      async (m) => {
        const identity = await m.findOneBy(Identity, { tenantId, id });
        if (!identity) throw new NotFoundException('Identity not found');
        const accounts = await m.find(Account, {
          where: { tenantId, identityId: id },
          order: { username: 'ASC', id: 'ASC' },
        });
        const grants = accounts.length
          ? await m
              .createQueryBuilder(AccountAuthorization, 'membership')
              .where('membership.tenantId=:tenantId AND membership.accountId IN (:...accountIds)', {
                tenantId,
                accountIds: accounts.map((a) => a.id),
              })
              .orderBy(
                'account_last_observed(membership.tenant_id,membership.account_id,membership.observed_at)',
                'DESC',
              )
              .addOrderBy('membership.id', 'ASC')
              .getMany()
          : [];
        const authorizations = grants.length
          ? await m.find(Authorization, {
              where: { tenantId, id: In([...new Set(grants.map((g) => g.authorizationId))]) },
            })
          : [];
        const provisioningOperations = await m.find(ProvisioningOperation, {
          where: { tenantId, identityId: id },
          select: {
            id: true,
            applicationId: true,
            action: true,
            status: true,
            fulfillment: true,
            inherited: true,
            verifiedAt: true,
            attestedAt: true,
            requestItemId: true,
            attempts: true,
            error: true,
            createdAt: true,
            finishedAt: true,
          },
          order: { createdAt: 'DESC', id: 'DESC' },
          take: 100,
        });
        const applicationIds = [
          ...new Set([...accounts, ...provisioningOperations].map((item) => item.applicationId)),
        ];
        const applications = applicationIds.length
          ? await m.find(Application, {
              where: { tenantId, id: In(applicationIds) },
              select: { id: true, name: true },
            })
          : [];
        const definitions = await m.find(IdentityAttributeDefinition, {
          where: { tenantId, identityType: identity.kind },
          order: { displayName: 'ASC' },
        });
        const manager = identity.managerId
          ? await m.findOne(Identity, {
              where: { tenantId, id: identity.managerId },
              select: { id: true, displayName: true },
            })
          : null;
        return {
          identityType: await m.findOneBy(IdentityType, { tenantId, key: identity.kind }),
          identity,
          accounts,
          grants,
          authorizations,
          applications,
          definitions,
          manager,
          provisioningOperations,
        };
      },
      actor,
    );
  }
}
