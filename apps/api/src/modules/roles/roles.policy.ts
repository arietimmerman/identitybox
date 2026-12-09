import { BadRequestException } from '@nestjs/common';
import type { RoleRule as Rule } from '../../contracts/role-rule';
import type { Filter } from '../reporting/query';
export type { RoleRule as Rule } from '../../contracts/role-rule';

export function validateRule(rule: unknown): Rule | null {
  if (rule == null) return null;
  if (!rule || typeof rule !== 'object' || Array.isArray(rule))
    throw new BadRequestException('Assignment rule must be an object');
  const value = rule as Record<string, unknown>;
  if (value.type === 'filter') {
    if (
      !value.filter ||
      typeof value.filter !== 'object' ||
      JSON.stringify(value.filter).length > 16000
    )
      throw new BadRequestException('Supply identity conditions (maximum 16 KB)');
    return { type: 'filter', filter: value.filter as Filter };
  }
  if (value.type === 'javascript') {
    if (typeof value.code !== 'string' || !value.code.trim() || value.code.length > 10000)
      throw new BadRequestException(
        'JavaScript rule code is required and must be under 10,000 characters',
      );
    return value as Rule;
  }
  throw new BadRequestException('Choose a filter or JavaScript assignment rule');
}
