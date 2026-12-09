import { identityboxWorkloadAlias, workloadSubject, workloadAudience } from './federation-contract';
import { issueWorkloadAssertion } from '../../../../../platform/security/workload-issuer';
import { BadRequestException } from '@nestjs/common';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { assertExternalExecution } from '../../../../../platform/database/tenant-runtime';

/** Only deployment operators choose files and bind runtime identities to tenants/apps. */
export async function workloadAssertion(
  tenant: string,
  alias: string,
  directoryId: string,
  clientId: string,
): Promise<string> {
  assertExternalExecution(tenant);
  if (alias === identityboxWorkloadAlias) {
    if (
      ![directoryId, clientId].every((value) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
      )
    )
      throw new BadRequestException('Invalid Entra workload identity');
    return issueWorkloadAssertion(
      tenant,
      workloadSubject(tenant, directoryId, clientId),
      workloadAudience,
    );
  }
  try {
    const identities = JSON.parse(process.env.ENTRA_WORKLOAD_IDENTITIES ?? '{}');
    if (!Object.hasOwn(identities, alias)) throw new Error();
    const identity = identities[alias];
    if (
      identity.tenantId !== tenant ||
      identity.directoryId !== directoryId ||
      identity.clientId !== clientId ||
      typeof identity.tokenFile !== 'string' ||
      !isAbsolute(identity.tokenFile)
    )
      throw new Error();
    // Reopen each time so projected volume rotation is observed. Never persist assertions.
    const file = await open(identity.tokenFile, 'r');
    try {
      if (!(await file.stat()).isFile()) throw new Error();
      const buffer = Buffer.alloc(65537);
      let size = 0;
      while (size < buffer.length) {
        const { bytesRead } = await file.read(buffer, size, buffer.length - size, null);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > 65536) throw new Error();
      const assertion = buffer.subarray(0, size).toString('utf8').trim();
      if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(assertion)) throw new Error();
      return assertion;
    } finally {
      await file.close();
    }
  } catch {
    throw new BadRequestException(
      'Workload identity unavailable; check deployment configuration and federation trust',
    );
  }
}
