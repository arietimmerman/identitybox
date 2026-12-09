import { BadRequestException } from '@nestjs/common';
export function fail(message: string): never {
  throw new BadRequestException(message);
}

export function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function keys(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some((k) => !allowed.includes(k))) fail('Unsupported configuration field');
}

export function string(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) fail(`Invalid ${name}`);
}
