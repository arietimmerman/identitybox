import { BadRequestException } from '@nestjs/common';

export function pageOffset(value: unknown = 0): number {
  const offset = Number(value);
  if (!validOffset(offset, 10000000)) throw new BadRequestException('Invalid offset');
  return offset;
}
export function pageLimit(value: unknown, defaultLimit: number, maximum = 100): number {
  const limit = Number(value ?? defaultLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximum)
    throw new BadRequestException(`limit must be between 1 and ${maximum}`);
  return limit;
}

/** Pure predicates; each endpoint retains its own limits and error response. */
export function validOffset(value: unknown, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= maximum;
}
export function validSearch(value: unknown, maximum = 200): value is string {
  return typeof value === 'string' && value.length <= maximum;
}
