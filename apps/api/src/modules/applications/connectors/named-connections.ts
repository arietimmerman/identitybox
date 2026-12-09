import { BadRequestException } from '@nestjs/common';
import { credentialTarget } from '../../../platform/security/credential-provider';
import type { NamedConnection } from './remote-config';
export function namedConnections(config: any): Record<string, NamedConnection> {
  return config?.connections ?? config?.provisioning?.connections ?? {};
}
export function validateNamedConnectionChanges(tenant: string, previous: unknown, next: unknown) {
  const before = namedConnections(previous),
    after = namedConnections(next);
  for (const [key, value] of Object.entries(before)) {
    const updated = after[key];
    if (
      !updated ||
      updated.baseUrl !== value.baseUrl ||
      updated.oauth2?.tokenUrl !== value.oauth2?.tokenUrl
    )
      throw new BadRequestException(
        'Existing named connection destinations cannot change or be removed; disable their operations instead',
      );
  }
  for (const value of Object.values(after))
    if (value.auth !== 'none') credentialTarget(tenant, value.credentialReference);
}
