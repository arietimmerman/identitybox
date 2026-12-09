import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { IdentityAttributeDefinition } from './identity-configuration.entities';
import { Identity } from './identity.entity';
import { AttributeValues } from './identity.types';

export type Definition = Pick<
  IdentityAttributeDefinition,
  'key' | 'dataType' | 'required' | 'multiValued'
>;

/** Validate customer values, not raw account/authorization source payloads. */
export function validateIdentityAttributes(
  values: AttributeValues,
  definitions: Definition[],
): void {
  if (values === null || typeof values !== 'object' || Array.isArray(values)) {
    throw new BadRequestException('Identity attributes must be a JSON object');
  }
  const known = new Set(definitions.map((definition) => definition.key));
  for (const key of Object.keys(values)) {
    if (!known.has(key)) throw new BadRequestException(`Unknown identity attribute: ${key}`);
  }
  for (const definition of definitions) {
    const value = Object.hasOwn(values, definition.key) ? values[definition.key] : undefined;
    // Optional attributes may be absent or explicitly null. Required values must
    // be present, non-null, and non-empty for strings and arrays; false/0 are valid.
    if (value === undefined || value === null) {
      if (definition.required)
        throw new BadRequestException(`Required identity attribute: ${definition.key}`);
      continue;
    }
    if (definition.multiValued && !Array.isArray(value)) {
      throw new BadRequestException(`Identity attribute ${definition.key} must be an array`);
    }
    const items = definition.multiValued ? (value as unknown[]) : [value];
    if (definition.required && items.length === 0)
      throw new BadRequestException(`Required identity attribute: ${definition.key}`);
    for (const item of items) {
      const valid =
        definition.dataType === 'object'
          ? item !== null && typeof item === 'object' && !Array.isArray(item)
          : typeof item === definition.dataType &&
            (definition.dataType !== 'number' || Number.isFinite(item));
      if (!valid || (definition.required && typeof item === 'string' && !item.trim())) {
        throw new BadRequestException(
          `Invalid ${definition.dataType} value for identity attribute: ${definition.key}`,
        );
      }
    }
  }
}

/** Call within TenantContext.run. Replaces the entire attribute object. */
export async function replaceIdentityAttributes(
  manager: EntityManager,
  tenantId: string,
  identityId: string,
  values: AttributeValues,
): Promise<void> {
  const identity = await manager.findOne(Identity, {
    where: { tenantId, id: identityId },
    lock: { mode: 'pessimistic_write' },
  });
  if (!identity) throw new NotFoundException('Identity not found');
  const definitions = await manager.findBy(IdentityAttributeDefinition, {
    tenantId,
    identityType: identity.kind,
  });
  validateIdentityAttributes(values, definitions);
  const result = await manager
    .createQueryBuilder()
    .update(Identity)
    .set({ attributes: () => 'CAST(:values AS jsonb)' })
    .where('tenant_id = :tenantId AND id = :identityId', { tenantId, identityId })
    .setParameter('values', JSON.stringify(values))
    .execute();
  if (!result.affected) throw new NotFoundException('Identity not found');
}
