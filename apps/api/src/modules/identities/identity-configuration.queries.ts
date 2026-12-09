import { NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { IdentityType } from './identity-configuration.entities';

export async function findIdentityType(
  m: EntityManager,
  tenant: string,
  key: string,
  lock = false,
) {
  const type = await m.findOne(IdentityType, {
    where: { tenantId: tenant, key },
    ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
  });
  if (!type) throw new NotFoundException('Identity type not found');
  return type;
}
