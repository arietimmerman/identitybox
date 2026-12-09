import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IdentityConfiguration } from '../../src/modules/identities/identity-configuration.service';
import { Account } from '../../src/modules/applications/account.entities';
import { Identity } from '../../src/modules/identities/identity.entity';
import {
  IdentityAttributeDefinition,
  IdentityAttributeMapping,
  IdentityAttributeRefreshPlan,
  IdentityType,
} from '../../src/modules/identities/identity-configuration.entities';
import { Application } from '../../src/modules/applications/application.entity';

function fixture() {
  let saved = false;
  let queued = false;
  let changed = false;
  const identity = {
    id: 'identity',
    tenantId: 'tenant',
    kind: 'human',
    status: 'inactive',
    version: 1,
    attributes: { department: 'Old' },
  };
  const manager = {
    findOneBy: async (entity: unknown) =>
      entity === Identity
        ? { ...identity, version: changed ? 2 : 1 }
        : entity === IdentityAttributeRefreshPlan
          ? {
              version: 1,
              rules: [
                { target: 'label', sourcePath: ['department'], transforms: [], missing: 'skip' },
              ],
            }
          : null,
    findOne: async (entity: unknown) =>
      entity === IdentityType ? { key: 'human' } : { ...identity },
    find: async (entity: unknown) => {
      if (entity === Account)
        return [
          { id: 'account', applicationId: 'source', version: 1, attributes: { department: 'New' } },
        ];
      if (entity === IdentityAttributeMapping)
        return [
          {
            id: 'mapping',
            applicationId: 'source',
            version: 1,
            rules: [{ target: 'department', sourcePath: ['department'], transforms: [] }],
          },
        ];
      if (entity === IdentityAttributeDefinition)
        return ['department', 'label'].map((key) => ({
          id: key,
          key,
          version: 1,
          dataType: 'string',
          required: false,
          multiValued: false,
        }));
      if (entity === Application)
        return [
          {
            id: 'target',
            provisioningPolicy: {
              defaultAccountType: 'user',
              accountPolicies: [{ accountType: 'user', enabled: true }],
              lifecyclePolicies: [],
              attributeSyncPolicies: [],
            },
          },
        ];
      return [];
    },
    save: async (_: unknown, value: any) => {
      saved = true;
      return value;
    },
  };
  const transforms = {
    evaluate: async (_tenant: string, _actor: string, source: any) => ({
      mapped: { department: source.department },
    }),
    evaluatePrepared: async () => ({ mapped: { label: 'Refreshed' } }),
  };
  const service = new IdentityConfiguration(
    { run: async (_tenant: string, _id: string, work: any) => work(manager) } as any,
    transforms as any,
    {
      queueIn: async (_m: unknown, tenant: string, _app: unknown, refreshed: any) => {
        assert.equal(tenant, 'tenant');
        assert.equal(refreshed.attributes.department, 'New');
        assert.equal(refreshed.attributes.label, 'Refreshed');
        queued = true;
      },
    } as any,
  );
  return {
    service,
    transforms,
    state: () => ({ saved, queued }),
    change: () => {
      changed = true;
    },
  };
}

test('single identity refresh applies source mappings and refresh plan before provisioning, including inactive identities', async () => {
  const f = fixture();
  const result = await f.service.refreshIdentity('tenant', 'actor', 'identity');
  assert.deepEqual(result.attributes, { department: 'New', label: 'Refreshed' });
  assert.deepEqual(f.state(), { saved: true, queued: true });
});

test('concurrent identity changes prevent refresh writes and provisioning', async () => {
  const f = fixture();
  f.transforms.evaluatePrepared = async () => {
    f.change();
    return { mapped: { label: 'Refreshed' } };
  };
  await assert.rejects(
    f.service.refreshIdentity('tenant', 'actor', 'identity'),
    /changed during refresh/,
  );
  assert.deepEqual(f.state(), { saved: false, queued: false });
});

test('transform failures do not write attributes or queue provisioning', async () => {
  const f = fixture();
  f.transforms.evaluatePrepared = async () => {
    throw new Error('Transform failed');
  };
  await assert.rejects(
    f.service.refreshIdentity('tenant', 'actor', 'identity'),
    /Transform failed/,
  );
  assert.deepEqual(f.state(), { saved: false, queued: false });
});
