import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import {
  BasicConnector,
  ConnectorContext,
} from '../../src/modules/applications/connectors/basic.connector';
import {
  createConnector,
  validateConfig,
} from '../../src/modules/applications/connectors/connectors.registry';
import type { EntraConfig } from '../../src/modules/applications/connectors/definitions/entra/configuration';
import {
  EntraConnector,
  entraWebServices,
} from '../../src/modules/applications/connectors/definitions/entra/connector';
import {
  ScimConnector,
  scimWebServices,
} from '../../src/modules/applications/connectors/definitions/scim/connector';
import { WebServicesConnector } from '../../src/modules/applications/connectors/definitions/webservices/connector';
import {
  ScimConfig,
  WebServicesConfig,
} from '../../src/modules/applications/connectors/remote-config';
import { collectInventory } from '../support/collect-inventory';

const scim: ScimConfig = {
  baseUrl: 'https://example.test/scim/v2',
  auth: 'bearer',
  usersPath: 'Users',
  groupsPath: 'Groups',
  pageSize: 1,
  aggregateGroups: true,
};
const entra: EntraConfig = {
  directoryId: '11111111-1111-1111-1111-111111111111',
  clientId: '22222222-2222-2222-2222-222222222222',
  userProperties: [],
  groupProperties: [],
};
const context: ConnectorContext = {
  tenant: 'tenant',
  actor: 'actor',
  secret: 'secret',
  script: async () => {
    throw new Error('Native protocols must not need JavaScript');
  },
};

test('registered specialized connectors inherit the web services execution methods', () => {
  for (const connector of [new ScimConnector(scim, context), new EntraConnector(entra, context)]) {
    assert.ok(connector instanceof BasicConnector);
    assert.ok(connector instanceof WebServicesConnector);
    assert.equal(connector.aggregate, WebServicesConnector.prototype.aggregate);
    assert.equal(connector.provision, WebServicesConnector.prototype.provision);
    assert.deepEqual(connector.definition.parent, { id: 'webservices', version: 1 });
  }
  assert.ok(createConnector('scim', scim, context) instanceof ScimConnector);
  assert.ok(createConnector('entra', entra, context) instanceof EntraConnector);
});

for (const kind of ['scim', 'entra'] as const) {
  test(`${kind}: generic and specialized connectors aggregate and provision identically`, async () => {
    async function execute(generic: boolean) {
      const requests: unknown[] = [];
      const transport: typeof fetch = async (input, init) => {
        const url = new URL(String(input));
        requests.push({
          url: url.href,
          method: init?.method ?? 'GET',
          body: init?.body ? String(init.body) : undefined,
          authorization: new Headers(init?.headers).get('authorization'),
        });
        assert.equal(init?.redirect, 'error');
        if (url.pathname.endsWith('/token')) return Response.json({ access_token: 'access-token' });
        if (init?.method === 'POST') return Response.json({ id: 'created' });
        if (init?.method && init.method !== 'GET') return new Response(null, { status: 204 });
        if (kind === 'scim')
          return Response.json({
            totalResults: 1,
            startIndex: 1,
            Resources: url.pathname.endsWith('/Users')
              ? [{ id: 'u', userName: 'alice', active: false, nested: { value: 0 } }]
              : [{ id: 'g', displayName: 'Readers', members: [{ value: 'u' }] }],
          });
        return Response.json({
          value: url.pathname.endsWith('/users')
            ? [{ id: 'u', userPrincipalName: 'alice', accountEnabled: false, nested: { value: 0 } }]
            : url.pathname.endsWith('/groups')
              ? [{ id: 'g', displayName: 'Readers' }]
              : [{ id: 'u' }],
        });
      };
      const options = { ...context, transport };
      const connector = generic
        ? new WebServicesConnector(
            kind === 'scim' ? scimWebServices(scim) : entraWebServices(entra),
            options,
          )
        : kind === 'scim'
          ? new ScimConnector(scim, options)
          : new EntraConnector(entra, options);
      const snapshot = await collectInventory(connector);
      let sends = 0;
      for (const action of [
        'create',
        'update',
        'enable',
        'disable',
        'delete',
        'assign',
        'unassign',
      ] as const) {
        await connector.provision({
          action,
          externalId: action === 'create' ? null : 'u',
          entitlementId: 'g',
          attributes: { userName: 'alice', userPrincipalName: 'alice' },
          beforeSend: async () => {
            sends++;
          },
        });
      }
      // Entra assignment is already present and therefore needs no write.
      assert.equal(sends, kind === 'entra' ? 6 : 7);
      return {
        snapshot,
        requests,
        source: connector.sourceIdentity,
        lookup: connector.canFindAccount,
        verification: connector.canReadMembership,
      };
    }
    const native = await execute(false);
    assert.deepEqual(await execute(true), native);
    assert.equal(native.snapshot.accounts[0].status, 'disabled');
    assert.deepEqual(native.snapshot.memberships, [{ account: 'u', authorization: 'g' }]);
  });
}

test('explicit overrides replace inherited operations and disabled operations send nothing', async () => {
  let sends = 0;
  const config = scimWebServices(scim);
  config.operations.create = { enabled: false, method: 'POST', path: 'Users' };
  config.operations.update = { enabled: true, method: 'PUT', path: 'custom/{externalId}' };
  const connector = new WebServicesConnector(config, {
    ...context,
    transport: async (input, init) => {
      sends++;
      assert.equal(String(input), 'https://example.test/scim/v2/custom/u%2Fid');
      assert.equal(init?.method, 'PUT');
      assert.deepEqual(JSON.parse(String(init?.body)), { custom: false });
      return new Response(null, { status: 204 });
    },
  });
  assert.equal(connector.supports('create'), false);
  await assert.rejects(
    connector.provision({ action: 'create', externalId: null, attributes: {} }),
    /enable/,
  );
  assert.equal(sends, 0);
  await connector.provision({
    action: 'update',
    externalId: 'u/id',
    attributes: { custom: false },
  });
  assert.equal(sends, 1);
  // Removing an override restores the inherited protocol on the next connection.
  delete config.operations.create;
  assert.equal(new WebServicesConnector(config, context).supports('create'), true);
  assert.equal(connector.supports('create'), false);
  assert.equal(
    new ScimConnector({ ...scim, aggregateGroups: false }, context).supports('assign'),
    false,
  );
});

test('generic OAuth is scoped to its token endpoint and obtains one token for all aggregate pages', async () => {
  const config: WebServicesConfig = {
    baseUrl: 'https://api.example.test/v1',
    auth: 'oauth2',
    oauth2: { tokenUrl: 'https://auth.example.test/token', clientId: 'client', scope: 'read' },
    operations: { aggregate: { enabled: true, method: 'GET', path: 'users' } },
  };
  let tokens = 0,
    pages = 0;
  const connector = new WebServicesConnector(config, {
    ...context,
    script: async () => {
      throw new Error('No scripts required');
    },
    transport: async (input, init) => {
      if (String(input) === config.oauth2!.tokenUrl) {
        tokens++;
        assert.equal(new Headers(init?.headers).get('authorization'), null);
        assert.equal(new URLSearchParams(String(init?.body)).get('client_secret'), 'secret');
        return Response.json({ access_token: 'access-token' });
      }
      pages++;
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer access-token');
      assert.equal(init?.body, undefined);
      return Response.json({
        accounts: [],
        authorizations: [],
        memberships: [],
        ...(pages === 1 ? { next: 'users?page=2' } : {}),
      });
    },
  });
  await collectInventory(connector);
  assert.equal(tokens, 1);
  assert.equal(pages, 2);
});

test('protocol validation and destination boundaries cannot be bypassed by overrides', async () => {
  const good = entraWebServices(entra);
  for (const config of [
    { ...good, protocol: { ...good.protocol, version: 2 } },
    { ...good, baseUrl: 'https://attacker.test/v1.0' },
    { ...good, oauth2: { ...good.oauth2, tokenUrl: 'https://attacker.test/token' } },
    { ...good, oauth2: { ...good.oauth2, clientSecret: 'plaintext' } },
    {
      ...good,
      operations: {
        create: { enabled: true, method: 'POST', path: 'https://attacker.test/users' },
      },
    },
  ])
    assert.throws(() => validateConfig('webservices', config));
  let calls = 0;
  const connector = new WebServicesConnector(scimWebServices(scim), {
    ...context,
    transport: async () => {
      calls++;
      return Response.json({
        totalResults: 2,
        Resources: [{ id: 'u', userName: 'alice' }],
        startIndex: 1,
      });
    },
  });
  await assert.rejects(collectInventory(connector));
  assert.equal(calls, 2);
  const original = new EntraConnector(entra, context);
  const other = new EntraConnector(
    { ...entra, directoryId: '33333333-3333-3333-3333-333333333333' },
    context,
  );
  assert.notEqual(original.sourceIdentity, other.sourceIdentity);
  assert.equal(original.sourceIdentity, new WebServicesConnector(good, context).sourceIdentity);
});

test('credentials and write markers stay out of isolated script contexts', async () => {
  let marked = false;
  const config: WebServicesConfig = {
    baseUrl: 'https://example.test/api',
    auth: 'bearer',
    operations: {
      create: { enabled: true, method: 'POST', path: 'users', requestScript: 'request' },
    },
  };
  const connector = new WebServicesConnector(config, {
    ...context,
    script: async (_code, input) => {
      assert.ok(!JSON.stringify(input).includes('secret'));
      assert.equal(marked, false);
      return input.request;
    },
    transport: async (_input, init) => {
      assert.equal(marked, true);
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer secret');
      return Response.json({ id: 'created' });
    },
  });
  await connector.provision({
    action: 'create',
    externalId: null,
    attributes: {},
    beforeSend: async () => {
      marked = true;
    },
  });
});

test('optional lookup and verification capabilities require credentials before making requests', async () => {
  const connector = new EntraConnector(entra, {
    ...context,
    secret: '',
    transport: async () => {
      throw new Error('Must not send a request without credentials');
    },
  });
  await assert.rejects(connector.findAccount('alice'), /Configure the application credential/);
  await assert.rejects(connector.readMembership('u', 'g'), /Configure the application credential/);
});
