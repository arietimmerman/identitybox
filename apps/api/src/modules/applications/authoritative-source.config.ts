import { BadRequestException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { AuthoritativeSourceConfig } from './authoritative-source.types';

export function validateAuthoritativeSource(
  value: unknown,
): asserts value is AuthoritativeSourceConfig | null {
  if (value === null) return;
  const c = value as AuthoritativeSourceConfig;
  const path = (v: unknown) =>
    Array.isArray(v) &&
    v.length > 0 &&
    v.length <= 16 &&
    v.every(
      (k) =>
        typeof k === 'string' &&
        k.length > 0 &&
        k.length <= 200 &&
        !['__proto__', 'prototype', 'constructor'].includes(k),
    );
  if (
    !c ||
    typeof c !== 'object' ||
    Array.isArray(c) ||
    Object.keys(c).some(
      (k) =>
        ![
          'identityType',
          'displayNamePath',
          'emailPath',
          'statusPath',
          'accountType',
          'ownerIdentityId',
          'ownerWorkgroupId',
        ].includes(k),
    ) ||
    (c.accountType !== undefined && !/^[a-z][a-z0-9_-]{0,63}$/.test(c.accountType)) ||
    (c.ownerIdentityId !== undefined && !isUUID(c.ownerIdentityId)) ||
    (c.ownerWorkgroupId !== undefined && !isUUID(c.ownerWorkgroupId)) ||
    !!(c.ownerIdentityId && c.ownerWorkgroupId) ||
    typeof c.identityType !== 'string' ||
    !/^[a-z][a-z0-9_-]{0,63}$/.test(c.identityType) ||
    !path(c.displayNamePath) ||
    !path(c.emailPath) ||
    (c.statusPath !== undefined && !path(c.statusPath))
  ) {
    throw new BadRequestException('Invalid authoritative source configuration');
  }
}
