import { ConflictException } from '@nestjs/common';

/** Call after acquiring the domain's existing lock, inside its tenant transaction. */
export function checkVersion(record: { version: number }, version: unknown, label: string) {
  if (record.version !== version)
    throw new ConflictException(`${label} changed; reload before saving`);
}
