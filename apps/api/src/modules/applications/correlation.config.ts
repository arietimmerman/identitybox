import { BadRequestException } from '@nestjs/common';
import {
  type AttributeMapping,
  validateRules,
  RUNTIME_VERSION,
} from '../../platform/transforms/core';
import type { CorrelationConfig } from './correlation.types';

export const identityFields = new Set([
  'id',
  'displayName',
  'email',
  'externalId',
  'source',
  'kind',
]);

export const accountFields = new Set(['externalId', 'username', 'status', 'accountType']);

export function validPath(value: unknown, fields: Set<string>): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 16 &&
    value.every(
      (v) =>
        typeof v === 'string' &&
        v.length > 0 &&
        v.length <= 200 &&
        !['__proto__', 'constructor', 'prototype'].includes(v),
    ) &&
    (value.length === 1 ? fields.has(value[0]) : value[0] === 'attributes')
  );
}

export function validateCorrelation(value: unknown): asserts value is CorrelationConfig {
  const invalid = () => {
    throw new BadRequestException('Invalid correlation configuration');
  };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const c = value as Record<string, unknown>;
  if (c.mode === 'rules') {
    if (
      Object.keys(c).some((k) => !['mode', 'rules'].includes(k)) ||
      !Array.isArray(c.rules) ||
      c.rules.length < 1 ||
      c.rules.length > 20
    )
      return invalid();
    for (const rule of c.rules) {
      if (!rule || !['attribute', 'javascript'].includes(rule.mode)) return invalid();
      validateCorrelation(rule);
    }
    return;
  }
  const allowed =
    c.mode === 'disabled'
      ? ['mode']
      : c.mode === 'attribute'
        ? ['mode', 'accountPath', 'identityPath', 'ignoreCase']
        : c.mode === 'javascript'
          ? ['mode', 'identityPath', 'code']
          : [];
  if (!allowed.length || Object.keys(c).some((k) => !allowed.includes(k))) return invalid();
  if (c.mode === 'disabled') return;
  if (!validPath(c.identityPath, identityFields)) return invalid();
  if (c.mode === 'attribute') {
    if (!validPath(c.accountPath, accountFields) || typeof c.ignoreCase !== 'boolean')
      return invalid();
  } else {
    try {
      validateRules([scriptRule('key', c.code as string)]);
    } catch {
      throw new BadRequestException(
        'Correlation JavaScript must contain a function transform(account) and be at most 32 KiB',
      );
    }
  }
}

export function scriptRule(target: string, code: string): AttributeMapping {
  // A null script result allows the next correlation rule to run.
  return {
    target,
    sourcePath: [target],
    missing: 'clear',
    transforms: [{ op: 'javascript', code, runtime: RUNTIME_VERSION }],
  };
}
