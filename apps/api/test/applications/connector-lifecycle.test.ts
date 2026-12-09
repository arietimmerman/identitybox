import {
  entraConfiguration,
  entraSettings,
} from '../../src/modules/applications/connectors/definitions/entra/web-configuration';
import { createConnector } from '../support/production-connector';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import {
  accountActions,
  operationAvailable,
  scimConfiguration,
  scimSettings,
} from '../../src/contracts/connector-configuration';
import {
  emptyPolicyConfiguration,
  type PolicyConfiguration,
} from '../../src/contracts/provisioning-policies';
import { validateConfig } from '../../src/modules/applications/connectors/connectors.registry';
import type { CsvConfig } from '../../src/modules/applications/connectors/definitions/csv/configuration';
import type { EntraConfig } from '../../src/modules/applications/connectors/definitions/entra/configuration';
import { ScimConfig } from '../../src/modules/applications/connectors/remote-config';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import { collectInventory } from '../support/collect-inventory';

const scim: ScimConfig = {
  baseUrl: 'https://service.example/scim/v2',
  auth: 'bearer',
  usersPath: 'Users',
  groupsPath: 'Groups',
  pageSize: 100,
  aggregateGroups: true,
};
const entra: EntraConfig = {
  directoryId: '11111111-1111-1111-1111-111111111111',
  clientId: '22222222-2222-2222-2222-222222222222',
  userProperties: [],
  groupProperties: [],
};
const csv: CsvConfig = { delimiter: ',', idColumn: 'id', usernameColumn: 'name' };
const context = { tenant: 'tenant', actor: 'actor', secret: 'secret' };

test('CSV imports remain file-based while all five account operations use the configured write-back', async () => {
  const config: CsvConfig = { ...csv, provisioning: scimConfiguration(scim) };
  validateConfig('csv', config);
  const calls: { url: string; method: string; body: any }[] = [];
  let marked = 0;
  const connector = createConnector('csv', config, {
    ...context,
    transport: async (input, init) => {
      calls.push({
        url: String(input),
        method: init!.method!,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer secret');
      return init?.method === 'POST'
        ? Response.json({ id: 'created' })
        : new Response(null, { status: 204 });
    },
  });
  assert.equal(connector.provisioningMode, 'remote');
  assert.equal(connector.requiresCredential, true);
  for (const action of accountActions) {
    assert.equal(connector.supports(action), true);
    await connector.provision({
      action,
      externalId: action === 'create' ? null : 'u/1',
      attributes: { userName: 'alice' },
      beforeSend: async () => {
        marked++;
      },
    });
  }
  assert.equal(marked, 5);
  assert.deepEqual(
    calls.map((call) => call.method),
    ['POST', 'PATCH', 'PATCH', 'PATCH', 'DELETE'],
  );
  assert.equal(calls[2].body.Operations[0].value.active, true);
  assert.equal(calls[3].body.Operations[0].value.active, false);
  assert.equal(calls[4].url, 'https://service.example/scim/v2/Users/u%2F1');
  const snapshot = await collectInventory(connector, 'id,name\nu1,Alice');
  assert.equal(snapshot.accounts[0].username, 'Alice');
  assert.equal(calls.length, 5);
  const importOnly = createConnector('csv', csv, context);
  assert.equal(importOnly.provisioningMode, 'manual');
  await assert.rejects(
    importOnly.provision({ action: 'update', externalId: 'u', attributes: {} }),
    /write-back/,
  );
  assert.equal(importOnly.provisioningDestination, null);
  assert.equal(
    connector.provisioningDestination,
    createConnector('scim', scim, context).provisioningDestination,
  );
});

for (const type of ['scim', 'entra'] as const) {
  test(`${type} dedicated configuration preserves custom and disabled operations through the shared editor contract`, async () => {
    const original = type === 'scim' ? scimConfiguration(scim) : entraConfiguration(entra);
    original.operations = {
      update: { enabled: true, method: 'PUT', path: 'custom/{externalId}' },
      delete: { enabled: false, method: 'DELETE', path: 'users/{externalId}' },
    };
    const settings = type === 'scim' ? scimSettings(original) : entraSettings(original);
    validateConfig(type, settings);
    let writes = 0;
    const connector = createConnector(type, settings, {
      ...context,
      transport: async (input, init) => {
        if (String(input).endsWith('/token')) return Response.json({ access_token: 'token' });
        writes++;
        assert.equal(init?.method, 'PUT');
        assert.ok(String(input).endsWith('/custom/u%2F1'));
        assert.deepEqual(JSON.parse(String(init?.body)), { displayName: 'Alice' });
        return new Response(null, { status: 204 });
      },
    });
    for (const action of accountActions)
      assert.equal(connector.supports(action), operationAvailable(original, action));
    await connector.provision({
      action: 'update',
      externalId: 'u/1',
      attributes: { displayName: 'Alice' },
    });
    await assert.rejects(
      connector.provision({ action: 'delete', externalId: 'u/1', attributes: {} }),
      /enable/,
    );
    assert.equal(writes, 1);
    const roundtrip =
      type === 'scim'
        ? scimConfiguration(settings as ScimConfig)
        : entraConfiguration(settings as EntraConfig);
    assert.deepEqual(roundtrip, original);
  });
}

test('all nested and dedicated operation overrides retain destination and script validation', () => {
  const invalid = {
    update: { enabled: true, method: 'PUT', path: 'https://attacker.example/users' },
  };
  assert.throws(() => validateConfig('scim', { ...scim, operations: invalid }));
  assert.throws(() => validateConfig('entra', { ...entra, operations: invalid }));
  assert.throws(() =>
    validateConfig('csv', {
      ...csv,
      provisioning: { ...scimConfiguration(scim), operations: invalid },
    }),
  );
  assert.throws(() =>
    validateConfig('csv', {
      ...csv,
      provisioning: { ...scimConfiguration(scim), clientSecret: 'plaintext' },
    }),
  );
});

test('CSV without write-back never changes local account inventory for any lifecycle action', async () => {
  let transactions = 0;
  const service = new Provisioning(
    {
      run: async (_tenant: string, _request: string, work: any) =>
        work({
          query: async (sql: string) => {
            if (/^(WITH|SELECT)/i.test(sql.trim())) return [{ id: 'entitlement' }];
            transactions++;
            throw new Error('Must not write inventory');
          },
          save: async () => {
            transactions++;
            throw new Error('Must not write inventory');
          },
          delete: async () => {
            transactions++;
            throw new Error('Must not write inventory');
          },
        }),
    } as any,
    {} as any,
    {} as any,
  );
  for (const action of accountActions) {
    const app = {
      id: 'app',
      connectorType: 'csv',
      connectorConfig: csv,
      provisioningPolicy: {
        defaultAccountType: 'user',
        accountPolicies: [{ accountType: 'user', enabled: true }],
        lifecyclePolicies: [],
        attributeSyncPolicies: [],
      },
    };
    const identity = {
      id: 'identity',
      kind: 'human',
      status: 'active',
      email: 'alice@example.test',
      displayName: 'Alice',
      attributes: {},
    };
    const account =
      action === 'create' ? null : { externalId: 'u', username: 'alice', attributes: {} };
    await assert.rejects(
      (service as any).execute('tenant', app, identity, account, {
        action,
        payload: {},
        origin: { type: 'manual', sourceId: 'identity', reason: 'Manual account action' },
      }),
      /write-back/,
    );
  }
  assert.equal(transactions, 0);
});

test('enabled policies check explicit actions without hidden lifecycle defaults', async () => {
  let saves = 0;
  let config: ScimConfig | CsvConfig = scim;
  let type = 'scim';
  const manager = {
    findOne: async () => ({
      id: 'app',
      version: 1,
      connectorType: type,
      connectorConfig: config,
      provisioningPolicy: emptyPolicyConfiguration(),
    }),
    query: async () => [{ key: 'human', statuses: ['active', 'inactive'] }],
    save: async (_type: unknown, app: unknown) => {
      saves++;
      return app;
    },
  };
  const service = new Provisioning(
    {
      run: async (_tenant: string, _id: string, work: (m: unknown) => unknown) => work(manager),
    } as any,
    {} as any,
    {} as any,
  );
  const body: { version: number; policy: PolicyConfiguration } = {
    version: 1,
    policy: {
      ...emptyPolicyConfiguration(),
      accountPolicies: [
        {
          accountType: 'user',
          enabled: true,
          mappings: {
            create: [
              {
                target: 'userName',
                sourcePath: ['identity', 'email'],
                transforms: [],
                missing: 'skip',
              },
            ],
          },
        },
      ],
    },
  };
  const expectedMappings = structuredClone(body.policy.accountPolicies[0].mappings);
  const saved = await service.savePolicy('tenant', 'actor', 'app', body);
  const savedPolicy = saved.policy as PolicyConfiguration;
  assert.equal(savedPolicy.accountPolicies?.[0].accountType, 'user');
  assert.deepEqual(savedPolicy.accountPolicies?.[0].mappings, expectedMappings);
  assert.equal(saves, 1);
  config = { ...scim, operations: { create: { enabled: false, method: 'POST', path: 'Users' } } };
  await assert.rejects(
    service.savePolicy('tenant', 'actor', 'app', body),
    /create connector operation/,
  );
  config = {
    ...scim,
    operations: { disable: { enabled: false, method: 'PATCH', path: 'Users/{externalId}' } },
  };
  await service.savePolicy('tenant', 'actor', 'app', body);
  body.policy.lifecyclePolicies = [
    {
      identityType: 'human',
      accountType: 'user',
      enabled: true,
      rules: [{ toStatus: 'inactive', action: 'disable' }],
    },
  ];
  await assert.rejects(
    service.savePolicy('tenant', 'actor', 'app', body),
    /disable connector operation/,
  );
  body.policy.lifecyclePolicies = [];
  type = 'csv';
  config = csv;
  await assert.rejects(service.savePolicy('tenant', 'actor', 'app', body), /write-back/);
  config = { ...csv, provisioning: scimConfiguration(scim) };
  await service.savePolicy('tenant', 'actor', 'app', body);
  assert.equal(saves, 3);
});

test('runtime credential policy and setup metadata survive generic protocols and CSV write-back', () => {
  const tenant = '33333333-3333-3333-3333-333333333333';
  const config = { ...entra, workloadIdentity: 'identitybox' };
  const web = entraConfiguration(config);
  let requests = 0;
  const options = {
    ...context,
    tenant,
    secret: '',
    transport: async () => {
      requests++;
      return Response.json({});
    },
  };
  const connectors = [
    createConnector('entra', config, options),
    createConnector('webservices', web, options),
    createConnector('csv', { ...csv, provisioning: web }, options),
  ];
  const application = { applicationId: 'application', applicationVersion: 3 };
  const metadata = connectors[0].configurationMetadata(application);
  for (const connector of connectors) {
    assert.equal(connector.usesRuntimeCredential, true);
    assert.equal(connector.requiresCredential, false);
    assert.deepEqual(connector.configurationMetadata(application), metadata);
  }
  const federation = metadata.federation as Record<string, unknown>;
  assert.equal(
    federation.subject,
    `identitybox:tenant:${tenant}:entra:${entra.directoryId}:${entra.clientId}`,
  );
  assert.equal(federation.applicationVersion, 3);
  assert.equal(requests, 0);
  const ordinary = createConnector('scim', scim, context);
  assert.equal(ordinary.usesRuntimeCredential, false);
  assert.equal(ordinary.requiresCredential, true);
  assert.deepEqual(ordinary.configurationMetadata(application), {});
});
