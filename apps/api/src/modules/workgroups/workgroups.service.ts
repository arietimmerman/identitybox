import { validOffset, validSearch } from '../../platform/validation/pagination';
import { lockGovernance } from '../../platform/database/governance-lock';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager, In, QueryFailedError } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { Identity } from '../identities/identity.entity';
import { Workgroup, WorkgroupMember } from './workgroup.entities';
import { WorkgroupBody } from './workgroups.dto';

@Injectable()
export class Workgroups {
  constructor(private readonly context: TenantContext) {}
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  async save(tenant: string, actor: string, body: WorkgroupBody, id?: string) {
    if (!body.name.trim()) throw new BadRequestException('Workgroup name is required');
    const delta = body.identityIds === undefined;
    const added = body.addIdentityIds ?? [],
      removed = body.removeIdentityIds ?? [];
    if (
      (!delta && (body.addIdentityIds !== undefined || body.removeIdentityIds !== undefined)) ||
      added.some((id) => removed.includes(id))
    )
      throw new BadRequestException(
        'Choose replacement members or non-overlapping membership changes',
      );
    try {
      return await this.run(tenant, actor, async (m) => {
        // Name changes synchronize the platform entitlement in the same transaction.
        await lockGovernance(m, tenant);
        const workgroup = id
          ? await m.findOne(Workgroup, {
              where: { tenantId: tenant, id },
              lock: { mode: 'pessimistic_write' },
            })
          : m.create(Workgroup, { tenantId: tenant });
        if (!workgroup) throw new NotFoundException('Workgroup not found');
        if (id && body.version !== workgroup.version)
          throw new ConflictException('Workgroup changed; reload before saving');
        const ids = delta ? added : body.identityIds!;
        const identities = ids.length
          ? await m.find(Identity, {
              where: { tenantId: tenant, id: In(ids) },
              select: { id: true },
            })
          : [];
        if (identities.length !== ids.length)
          throw new BadRequestException('One or more identities were not found in this tenant');
        Object.assign(workgroup, { name: body.name.trim(), description: body.description ?? null });
        // Membership-only edits must also invalidate stale editors.
        if (id) workgroup.version++;
        const saved = await m.save(Workgroup, workgroup);
        if (!delta) await m.delete(WorkgroupMember, { tenantId: tenant, workgroupId: saved.id });
        else if (removed.length)
          await m.delete(WorkgroupMember, {
            tenantId: tenant,
            workgroupId: saved.id,
            identityId: In(removed),
          });
        for (let start = 0; start < ids.length; start += 1000) {
          await m
            .createQueryBuilder()
            .insert()
            .into(WorkgroupMember)
            .values(
              ids
                .slice(start, start + 1000)
                .map((identityId) => ({ tenantId: tenant, workgroupId: saved.id, identityId })),
            )
            .orIgnore()
            .execute();
        }
        return delta ? this.summary(m, tenant, saved.id) : this.detail(m, tenant, saved.id);
      });
    } catch (error) {
      if (error instanceof QueryFailedError && error.driverError.code === '23505')
        throw new ConflictException('A workgroup with this name already exists in this tenant');
      if (error instanceof QueryFailedError && error.driverError.code === '23503')
        throw new BadRequestException('Referenced record does not exist in this tenant');
      throw error;
    }
  }
  async detail(m: EntityManager, tenant: string, id: string) {
    const workgroup = await m.findOneBy(Workgroup, { tenantId: tenant, id });
    if (!workgroup) throw new NotFoundException('Workgroup not found');
    const members = await m.find(WorkgroupMember, { where: { tenantId: tenant, workgroupId: id } });
    const identities = members.length
      ? await m.find(Identity, {
          where: { tenantId: tenant, id: In(members.map((member) => member.identityId)) },
          order: { displayName: 'ASC' },
        })
      : [];
    return { ...workgroup, identities };
  }
  private validatePage(search: string, offset: number) {
    if (!validSearch(search) || !validOffset(offset, 10000000))
      throw new BadRequestException('Invalid search or offset');
    return search.trim().replace(/[!%_]/g, '!$&');
  }
  async summary(m: EntityManager, tenant: string, id: string) {
    const group = await m.findOneBy(Workgroup, { tenantId: tenant, id });
    if (!group) throw new NotFoundException('Workgroup not found');
    return {
      ...group,
      memberCount: await m.countBy(WorkgroupMember, { tenantId: tenant, workgroupId: id }),
    };
  }
  async directory(tenant: string, actor: string, search = '', offset = 0) {
    const term = this.validatePage(search, offset);
    return this.run(tenant, actor, async (m) => {
      const query = m.createQueryBuilder(Workgroup, 'w').where('w.tenant_id = :tenant', { tenant });
      if (term)
        query.andWhere(
          "(w.name ILIKE :search ESCAPE '!' OR w.description ILIKE :search ESCAPE '!')",
          { search: `%${term}%` },
        );
      const total = await query.getCount();
      const { entities, raw } = await query
        .addSelect(
          (sub) =>
            sub
              .select('COUNT(*)::int')
              .from(WorkgroupMember, 'member')
              .where('member.tenant_id = :tenant AND member.workgroup_id = w.id'),
          'member_count',
        )
        .orderBy('lower(w.name)', 'ASC')
        .addOrderBy('w.id', 'ASC')
        .skip(offset)
        .take(50)
        .getRawAndEntities();
      return {
        items: entities.map((group, index) => ({
          ...group,
          memberCount: Number(raw[index].member_count),
        })),
        total,
        offset,
        limit: 50,
      };
    });
  }
  async memberPage(
    tenant: string,
    actor: string,
    id: string,
    search = '',
    offset = 0,
    candidates = false,
  ) {
    const term = this.validatePage(search, offset);
    return this.run(tenant, actor, async (m) => {
      if (!(await m.existsBy(Workgroup, { tenantId: tenant, id })))
        throw new NotFoundException('Workgroup not found');
      const query = m
        .createQueryBuilder(Identity, 'i')
        .select(['i.id', 'i.displayName', 'i.email', 'i.status'])
        .where('i.tenant_id = :tenant', { tenant })
        .andWhere(
          `${candidates ? 'NOT ' : ''}EXISTS (SELECT 1 FROM workgroup_members member WHERE member.tenant_id = :tenant AND member.workgroup_id = :id AND member.identity_id = i.id)`,
          { id },
        );
      if (candidates) query.andWhere("i.status = 'active'");
      if (term)
        query.andWhere(
          "(i.display_name ILIKE :search ESCAPE '!' OR i.email ILIKE :search ESCAPE '!')",
          { search: `%${term}%` },
        );
      const [items, total] = await query
        .orderBy('lower(i.display_name)', 'ASC')
        .addOrderBy('i.id', 'ASC')
        .skip(offset)
        .take(50)
        .getManyAndCount();
      return {
        items: items.map(({ id, displayName, email, status }) => ({
          id,
          displayName,
          email,
          status,
        })),
        total,
        offset,
        limit: 50,
      };
    });
  }
  async selectorOptions(
    tenant: string,
    actor: string,
    search: string,
    kind: string,
    offset: number,
    category?: string,
  ) {
    if (!['all', 'identity', 'workgroup'].includes(kind))
      throw new BadRequestException('Choose identities, workgroups or all');
    if (!validOffset(offset, 10000000)) throw new BadRequestException('Invalid offset');
    if (category !== undefined && !['person', 'workload', 'device', 'other'].includes(category))
      throw new BadRequestException('Invalid identity category');
    const term = search.trim().slice(0, 200).replace(/[!%_]/g, '!$&');
    return this.run(tenant, actor, async (m) => {
      const includeIdentities = kind !== 'workgroup',
        includeGroups = kind !== 'identity';
      const countSql = `SELECT count(*)::int AS total FROM (
        ${includeIdentities ? `SELECT i.id FROM identities i WHERE i.tenant_id=$1 AND ($4::text IS NULL OR (i.status='active' AND EXISTS(SELECT 1 FROM identity_types t WHERE t.tenant_id=i.tenant_id AND t.key=i.kind AND t.category=$4))) AND ($2='' OR i.display_name ILIKE $3 ESCAPE '!' OR i.email ILIKE $3 ESCAPE '!')` : 'SELECT NULL::uuid AS id WHERE false'}
        UNION ALL
        ${includeGroups ? `SELECT w.id FROM workgroups w WHERE w.tenant_id=$1 AND ($2='' OR w.name ILIKE $3 ESCAPE '!')` : 'SELECT NULL::uuid AS id WHERE false'}
      ) results`;
      const parameters: unknown[] = [tenant, term, `%${term}%`];
      if (includeIdentities) parameters.push(category ?? null);
      const [counts] = await m.query(countSql, parameters);
      const itemsSql = `SELECT id,display_name AS "displayName",email,kind FROM (
        ${includeIdentities ? `SELECT i.id,i.display_name,i.email,'identity'::text AS kind FROM identities i WHERE i.tenant_id=$1 AND ($4::text IS NULL OR (i.status='active' AND EXISTS(SELECT 1 FROM identity_types t WHERE t.tenant_id=i.tenant_id AND t.key=i.kind AND t.category=$4))) AND ($2='' OR i.display_name ILIKE $3 ESCAPE '!' OR i.email ILIKE $3 ESCAPE '!')` : "SELECT NULL::uuid AS id,NULL::text AS display_name,NULL::text AS email,'identity'::text AS kind WHERE false"}
        UNION ALL
        ${includeGroups ? `SELECT w.id,w.name AS display_name,NULL::text AS email,'workgroup'::text AS kind FROM workgroups w WHERE w.tenant_id=$1 AND ($2='' OR w.name ILIKE $3 ESCAPE '!')` : "SELECT NULL::uuid AS id,NULL::text AS display_name,NULL::text AS email,'workgroup'::text AS kind WHERE false"}
      ) results ORDER BY lower(display_name),id LIMIT 50 OFFSET $${parameters.length + 1}`;
      return {
        items: await m.query(itemsSql, [...parameters, offset]),
        total: counts.total as number,
        offset,
        limit: 50,
      };
    });
  }
  async selectorOption(tenant: string, actor: string, kind: string, id: string) {
    return this.run(tenant, actor, async (m) => {
      if (kind === 'identity') {
        const identity = await m.findOne(Identity, {
          where: { tenantId: tenant, id },
          select: { id: true, displayName: true, email: true },
        });
        if (identity) return { ...identity, kind: 'identity' };
      } else if (kind === 'workgroup') {
        const workgroup = await m.findOne(Workgroup, {
          where: { tenantId: tenant, id },
          select: { id: true, name: true },
        });
        if (workgroup)
          return { id: workgroup.id, displayName: workgroup.name, email: null, kind: 'workgroup' };
      }
      throw new NotFoundException('Identity or workgroup not found');
    });
  }
}
