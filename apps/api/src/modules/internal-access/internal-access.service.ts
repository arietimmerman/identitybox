import { validOffset } from '../../platform/validation/pagination';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager, QueryFailedError } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { readablePredicate, resourceType } from './internal-access.policy';

@Injectable()
export class InternalAccess {
  constructor(private readonly context: TenantContext) {}
  run<T>(tenant: string, user: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, user);
  }
  async read(tenant: string, user: string, type: string, search = '', offset = 0, id?: string) {
    const resource = resourceType(type);
    if (typeof search !== 'string' || !validOffset(offset, 10000000) || search.length > 200)
      throw new BadRequestException('Invalid search or offset');
    // Explicit projections: never expose connector configuration, raw account data,
    // identity attributes or related objects merely because their parent is readable.
    const fields =
      resource === 'accounts'
        ? 'o.username AS name,o.status'
        : resource === 'identities'
          ? 'o.display_name AS name,o.email,o.kind,o.status'
          : resource === 'workgroups'
            ? 'o.name,o.description'
            : 'o.name,o.description,o.status';
    const name =
      resource === 'identities'
        ? 'o.display_name'
        : resource === 'accounts'
          ? 'o.username'
          : 'o.name';
    return this.run(tenant, user, async (m) => {
      const where = `o.tenant_id=$1 AND ${readablePredicate} AND ${name} ILIKE $4 AND ($5::uuid IS NULL OR o.id=$5)`;
      const params = [tenant, user, resource, `%${search.replace(/[\\%_]/g, '\\$&')}%`, id ?? null];
      const items = await m.query(
        `SELECT o.id,${fields} FROM ${resource} o WHERE ${where} ORDER BY ${name},o.id LIMIT 50 OFFSET $6`,
        [...params, offset],
      );
      if (id) {
        if (!items.length) throw new NotFoundException('Object not found');
        return items[0];
      }
      const [count] = await m.query(
        `SELECT count(*)::int AS total FROM ${resource} o WHERE ${where}`,
        params,
      );
      return { items, total: count.total, offset, limit: 50 };
    });
  }
  async change(tenant: string, user: string, sql: string, params: unknown[]) {
    return this.mutate(tenant, user, (m) => m.query(sql, [tenant, ...params]));
  }
  async mutate<T>(tenant: string, user: string, work: (m: EntityManager) => Promise<T>) {
    try {
      return await this.run(tenant, user, work);
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        ['23503', '23505', '23514'].includes(error.driverError.code)
      )
        throw new BadRequestException(
          'The assignment already exists or a referenced object is invalid for this tenant',
        );
      throw error;
    }
  }
}
