import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
export async function assertRoleEligibility(
  m: EntityManager,
  tenant: string,
  roleId: string,
  identityType: string,
) {
  const [result] = await m.query('SELECT role_accepts_identity_type($1,$2,$3) AS eligible', [
    tenant,
    roleId,
    identityType,
  ]);
  if (!result?.eligible)
    throw new BadRequestException(
      'This role or an included role is not available for the selected identity type',
    );
}
