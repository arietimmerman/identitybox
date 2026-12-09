import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Identity } from './identity.entity';
import { IdentityType } from './identity-configuration.entities';
import { Workgroup } from '../workgroups/workgroup.entities';

/** Accountability never changes account correlation or grants the owner's access. */
export async function validateIdentityOwnership(
  m: EntityManager,
  tenant: string,
  identity: Partial<Identity>,
  type: Pick<IdentityType, 'requireOwner' | 'category'>,
) {
  if (type.category === 'person') {
    if (identity.ownerIdentityId || identity.ownerWorkgroupId)
      throw new BadRequestException('Human identities have a manager, not an owner');
    if (type.requireOwner)
      throw new BadRequestException('Human identity types cannot require an owner');
  } else if (identity.managerId) {
    throw new BadRequestException('Non-human identities have an owner, not a manager');
  }
  if (identity.managerId) {
    if (identity.managerId === identity.id)
      throw new BadRequestException('An identity cannot manage itself');
    const manager = await m.findOneBy(Identity, { tenantId: tenant, id: identity.managerId });
    const managerType =
      manager && (await m.findOneBy(IdentityType, { tenantId: tenant, key: manager.kind }));
    if (!manager || managerType?.category !== 'person')
      throw new BadRequestException('Choose a human identity as manager');
  }
  if (identity.ownerIdentityId && identity.ownerWorkgroupId)
    throw new BadRequestException('Choose a person or workgroup as owner');
  if (type.requireOwner && !identity.ownerIdentityId && !identity.ownerWorkgroupId)
    throw new BadRequestException('This identity type requires an accountable owner');
  if (identity.ownerIdentityId) {
    if (identity.ownerIdentityId === identity.id)
      throw new BadRequestException('An identity cannot own itself');
    const owner = await m.findOneBy(Identity, { tenantId: tenant, id: identity.ownerIdentityId });
    const ownerType =
      owner && (await m.findOneBy(IdentityType, { tenantId: tenant, key: owner.kind }));
    if (!owner || owner.status !== 'active' || ownerType?.category !== 'person')
      throw new BadRequestException('Choose an active person as owner');
  }
  if (
    identity.ownerWorkgroupId &&
    !(await m.existsBy(Workgroup, { tenantId: tenant, id: identity.ownerWorkgroupId }))
  )
    throw new BadRequestException('Owner workgroup not found');
}
