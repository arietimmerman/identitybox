import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateIdentityOwnership } from '../../src/modules/identities/identity-ownership';
import { Identity } from '../../src/modules/identities/identity.entity';
import { IdentityType } from '../../src/modules/identities/identity-configuration.entities';
const people = { category: 'person', requireOwner: false } as const;
const workload = { category: 'workload', requireOwner: false } as const;
const manager = {
  findOneBy: async (entity: unknown, query: any) => {
    if (query.tenantId !== 'tenant') return null;
    if (entity === Identity)
      return query.id === 'person'
        ? { kind: 'employee', status: 'active' }
        : query.id === 'robot'
          ? { kind: 'robot', status: 'active' }
          : null;
    if (entity === IdentityType) return query.key === 'employee' ? people : workload;
    return null;
  },
  existsBy: async (_entity: unknown, query: any) =>
    query.tenantId === 'tenant' && query.id === 'group',
} as any;
test('humans allow a human manager or an absent manager and reject ownership', async () => {
  await validateIdentityOwnership(manager, 'tenant', {}, people);
  await validateIdentityOwnership(manager, 'tenant', { managerId: 'person' }, people);
  for (const fields of [{ ownerIdentityId: 'person' }, { ownerWorkgroupId: 'group' }])
    await assert.rejects(
      validateIdentityOwnership(manager, 'tenant', fields, people),
      /manager, not an owner/,
    );
  await assert.rejects(
    validateIdentityOwnership(manager, 'tenant', { id: 'person', managerId: 'person' }, people),
    /manage itself/,
  );
  await assert.rejects(
    validateIdentityOwnership(manager, 'tenant', { managerId: 'robot' }, people),
    /human identity as manager/,
  );
  await assert.rejects(
    validateIdentityOwnership(manager, 'other', { managerId: 'person' }, people),
    /human identity as manager/,
  );
});
test('non-humans allow a human or workgroup owner, reject managers and respect required ownership', async () => {
  await validateIdentityOwnership(manager, 'tenant', { ownerIdentityId: 'person' }, workload);
  await validateIdentityOwnership(manager, 'tenant', { ownerWorkgroupId: 'group' }, workload);
  await assert.rejects(
    validateIdentityOwnership(manager, 'tenant', { managerId: 'person' }, workload),
    /owner, not a manager/,
  );
  await assert.rejects(
    validateIdentityOwnership(manager, 'tenant', { ownerIdentityId: 'robot' }, workload),
    /active person as owner/,
  );
  await assert.rejects(
    validateIdentityOwnership(manager, 'tenant', {}, { ...workload, requireOwner: true }),
    /requires an accountable owner/,
  );
  await assert.rejects(
    validateIdentityOwnership(manager, 'tenant', {}, { ...people, requireOwner: true }),
    /cannot require an owner/,
  );
});
