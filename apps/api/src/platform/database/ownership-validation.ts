import { BadRequestException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { Identity } from '../../modules/identities/identity.entity';
import { Workgroup } from '../../modules/workgroups/workgroup.entities';

/** Ownership is one tenant-local identity or workgroup; lifecycle rules remain domain-owned. */
export async function validateOwner(
  m: EntityManager,
  tenant: string,
  owner: { ownerIdentityId?: string | null; ownerWorkgroupId?: string | null },
  label: string,
) {
  if (owner.ownerIdentityId && owner.ownerWorkgroupId)
    throw new BadRequestException('Choose an identity or a workgroup as owner');
  if (
    owner.ownerIdentityId &&
    !(await m.existsBy(Identity, { tenantId: tenant, id: owner.ownerIdentityId }))
  )
    throw new BadRequestException(`${label} owner not found`);
  if (
    owner.ownerWorkgroupId &&
    !(await m.existsBy(Workgroup, { tenantId: tenant, id: owner.ownerWorkgroupId }))
  )
    throw new BadRequestException(`${label} owner workgroup not found`);
}
