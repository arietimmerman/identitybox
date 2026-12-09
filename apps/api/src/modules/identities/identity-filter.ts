import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { queryCatalog } from '../reporting/catalog';
import { compile, Filter, QueryError } from '../reporting/query';

/** Compile the same typed, tenant-scoped selection used by Search & reports. */
export async function identityFilter(m: EntityManager, tenant: string, filter: Filter) {
  try {
    return compile(
      {
        version: 1,
        dataset: 'identities',
        filter,
        columns: ['id'],
        groups: [],
        measures: [],
        order: [],
      },
      await queryCatalog(m, tenant),
      tenant,
    );
  } catch (error) {
    if (error instanceof QueryError || error instanceof TypeError || error instanceof RangeError)
      throw new BadRequestException(
        error instanceof QueryError ? error.message : 'Invalid identity filter',
      );
    throw error;
  }
}

export function parseIdentityFilter(value: string): Filter {
  try {
    return JSON.parse(value);
  } catch {
    throw new BadRequestException('Invalid identity filter');
  }
}
