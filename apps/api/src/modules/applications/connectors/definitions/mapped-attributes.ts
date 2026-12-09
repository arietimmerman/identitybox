import { BadRequestException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { parseSchemaPath } from '../../../../contracts/account-schema';
import { object } from '../configuration.validation';

/** Transform targets remain flat identifiers. Native adapters opt into escaped JSON paths at their boundary. */
export function expandAccountMappings(
  attributes: Record<string, unknown>,
): Record<string, unknown> {
  if (!object(attributes)) throw new BadRequestException('Account attributes must be an object');
  const result: Record<string, unknown> = {};
  const mappings = Object.entries(attributes).map(([key, value]) => ({
    path: parseSchemaPath(key),
    value: structuredClone(value),
  }));
  mappings.sort(
    (a, b) =>
      a.path.length - b.path.length ||
      a.path.join('/').localeCompare(b.path.join('/'), 'en', { numeric: true }),
  );
  for (const { path, value } of mappings) {
    if (
      path.length > 20 ||
      path.some((key) => !key || ['__proto__', 'prototype', 'constructor'].includes(key))
    )
      throw new BadRequestException('Invalid native account field path');
    let target: Record<string, unknown> | unknown[] = result;
    for (let index = 0; index < path.length; index++) {
      const key = path[index];
      if (
        Array.isArray(target) &&
        (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) > target.length || Number(key) > 1000)
      )
        throw new BadRequestException('Map array values as a whole or use consecutive indexes');
      const record = target as Record<string, unknown>;
      if (index === path.length - 1) {
        if (Object.hasOwn(target, key) && !isDeepStrictEqual(record[key], value))
          throw new BadRequestException('Conflicting native account field mappings');
        record[key] = value;
      } else {
        if (!Object.hasOwn(target, key))
          record[key] = /^(0|[1-9][0-9]*)$/.test(path[index + 1]) ? [] : {};
        if (!object(record[key]) && !Array.isArray(record[key]))
          throw new BadRequestException('Conflicting native account field mappings');
        target = record[key] as Record<string, unknown> | unknown[];
      }
    }
  }
  return result;
}
