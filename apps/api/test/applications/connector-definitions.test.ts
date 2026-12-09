import { createConnector } from '../support/production-connector';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import type { ConnectorContext } from '../../src/modules/applications/connectors/basic.connector';
import {
  connectorRegistry,
  validateConfig,
} from '../../src/modules/applications/connectors/connectors.registry';
import {
  settingsConnectorManifests,
  settingsDefaults,
  type SettingsConnectorType,
} from '../../src/modules/applications/connectors/definitions/catalog';
import {
  LdapConnector,
  type DirectoryClient,
} from '../../src/modules/applications/connectors/definitions/ldap/connector';
import type {
  ConnectorManifest,
  SettingsConfig,
} from '../../src/modules/applications/connectors/definitions/types';
import { collectInventory } from '../support/collect-inventory';

function config(type: SettingsConnectorType): SettingsConfig {
  const value = settingsDefaults(type);
  Object.assign(value.settings, {
    ...Object.fromEntries(
      Object.entries(value.settings)
        .filter(([, v]) => !v)
        .map(([k]) => [k, 'example']),
    ),
    ...(type === 'gitlab' ? { baseUrl: 'https://gitlab.example.test' } : {}),
    ...(type === 'okta' ? { baseUrl: 'https://example.okta.com' } : {}),
    ...(type === 'google-workspace'
      ? { customerId: 'C123456', delegatedAdmin: 'admin@example.test' }
      : {}),
    ...(type === 'workday'
      ? { baseUrl: 'https://workday.example.test/report', report: 'Workers' }
      : {}),
    ...(type === 'successfactors' ? { baseUrl: 'https://sap.example.test/odata/v2' } : {}),
    ...(type === 'aws-identity-center'
      ? { baseUrl: 'https://scim.eu-west-1.amazonaws.com/tenant/scim/v2' }
      : {}),
    ...(type === 'ldap'
      ? {
          url: 'ldaps://directory.example.test:636',
          bindDn: 'cn=reader,dc=example',
          usersBase: 'ou=people,dc=example',
          groupsBase: 'ou=groups,dc=example',
        }
      : {}),
  });
  return value;
}
const context: ConnectorContext = { tenant: 'tenant', actor: 'actor', secret: 'secret' };
const json = (body: unknown, headers?: Record<string, string>) => Response.json(body, { headers });

for (const manifest of settingsConnectorManifests as readonly ConnectorManifest[]) {
  const type = manifest.id as SettingsConnectorType;
  test(`${type}: trusted registration, configuration version and capabilities agree with catalog`, () => {
    const previous = process.env.LDAP_ALLOWED_ENDPOINTS;
    process.env.LDAP_ALLOWED_ENDPOINTS = 'ldaps://directory.example.test:636';
    try {
      const value = config(type);
      validateConfig(type, value);
      const connector = createConnector(type, value, context);
      assert.equal(connector.definition.id, type);
      assert.equal(connector.definition.label, connectorRegistry[type].definition.label);
      assert.equal(connector.requiresCredential, true);
      for (const action of [
        'aggregate',
        'create',
        'update',
        'enable',
        'disable',
        'delete',
        'assign',
        'unassign',
      ] as const)
        assert.equal(connector.supports(action), manifest.actions.includes(action), action);
      assert.equal(connector.supports('create', 'service'), false);
      assert.throws(() => validateConfig(type, { ...value, version: 2 }));
      assert.throws(() =>
        validateConfig(type, { ...value, settings: { ...value.settings, password: 'plaintext' } }),
      );
    } finally {
      if (previous === undefined) delete process.env.LDAP_ALLOWED_ENDPOINTS;
      else process.env.LDAP_ALLOWED_ENDPOINTS = previous;
    }
  });
}

test('Workday retains report attributes and status, uses Basic auth and rejects duplicate IDs', async () => {
  const cfg = config('workday');
  let duplicate = false;
  const transport: typeof fetch = async (input, init) => {
    assert.equal(
      new Headers(init?.headers).get('authorization'),
      `Basic ${Buffer.from('example:secret').toString('base64')}`,
    );
    assert.equal(new URL(String(input)).searchParams.get('format'), 'json');
    const row = { Employee_ID: '42', User_Name: 'alice', Active: '1', Department: 'Engineering' };
    return json({ Report_Entry: duplicate ? [row, row] : [row] });
  };
  const connector = createConnector('workday', cfg, { ...context, transport });
  const snapshot = await collectInventory(connector);
  assert.equal(snapshot.accounts[0].status, 'active');
  assert.equal(snapshot.accounts[0].attributes.Department, 'Engineering');
  duplicate = true;
  await assert.rejects(collectInventory(connector), /duplicate/);
  await assert.rejects(
    connector.provision({ action: 'disable', externalId: '42', attributes: {} }),
    /imports inventory only/,
  );
});

test('SAP follows all OData pages, includes inactive users and confines next URLs before credentials are sent', async () => {
  const cfg = config('successfactors');
  let escape = false,
    calls = 0;
  const transport: typeof fetch = async (input) => {
    calls++;
    const url = new URL(String(input));
    assert.equal(url.hostname, 'sap.example.test');
    if (!url.searchParams.has('$skiptoken')) {
      assert.match(url.searchParams.get('$filter')!, /'t','f'/);
      assert.equal(url.searchParams.has('$top'), false);
      assert.equal(url.searchParams.get('paging'), 'snapshot');
      assert.equal(url.searchParams.get('customPageSize'), '100');
      return json({
        d: {
          results: [{ userId: '1', username: 'a', status: 't' }],
          __next: escape
            ? 'https://evil.example.test/page'
            : `${cfg.settings.baseUrl}/User?$skiptoken=2`,
        },
      });
    }
    return json({ d: { results: [{ userId: '2', username: 'b', status: 'f' }] } });
  };
  const connector = createConnector('successfactors', cfg, { ...context, transport });
  assert.deepEqual(
    (await collectInventory(connector)).accounts.map((a) => a.status),
    ['active', 'disabled'],
  );
  escape = true;
  calls = 0;
  await assert.rejects(collectInventory(connector), /configured base URL/);
  assert.equal(calls, 1);
});

test('BambooHR API key is runtime-only Basic username; cursor roster includes inactive employees', async () => {
  const cfg = config('bamboohr');
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(
      new Headers(init?.headers).get('authorization'),
      `Basic ${Buffer.from('secret:x').toString('base64')}`,
    );
    return url.searchParams.has('page[after]')
      ? json({ data: [{ employeeId: '2', workEmail: 'b@example.test', status: 'Inactive' }] })
      : json({
          data: [{ employeeId: '1', workEmail: 'a@example.test', status: 'Active' }],
          _links: { next: 'https://example.bamboohr.com/api/v1/employees?page[after]=next' },
        });
  };
  // Configuration validation and save-time capability checks work without resolving the secret.
  createConnector('bamboohr', cfg, { ...context, secret: '' });
  const connector = createConnector('bamboohr', cfg, { ...context, transport });
  assert.deepEqual(
    (await collectInventory(connector)).accounts.map((a) => a.status),
    ['active', 'disabled'],
  );
  assert.ok(!JSON.stringify(cfg).includes('secret'));
  await assert.rejects(
    collectInventory(createConnector('bamboohr', cfg, { ...context, secret: '', transport })),
    /API key/,
  );
});

test('Azure DevOps follows continuation headers and imports direct memberships', async () => {
  const calls: string[] = [];
  const transport: typeof fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url.href);
    if (url.pathname.endsWith('/users'))
      return url.searchParams.has('continuationToken')
        ? json({ value: [{ descriptor: 'u2', principalName: 'b' }] })
        : json(
            { value: [{ descriptor: 'u1', principalName: 'a' }] },
            { 'X-MS-ContinuationToken': 'next token' },
          );
    if (url.pathname.endsWith('/groups'))
      return json({ value: [{ descriptor: 'g', displayName: 'Developers' }] });
    return json({
      value: [
        { containerDescriptor: 'g', memberDescriptor: url.pathname.endsWith('u1') ? 'u1' : 'u2' },
      ],
    });
  };
  const snapshot = await collectInventory(
    createConnector('azure-devops', config('azure-devops'), {
      ...context,
      transport,
    }),
  );
  assert.equal(snapshot.accounts.length, 2);
  assert.equal(snapshot.memberships.length, 2);
  assert.ok(calls.some((url) => url.includes('continuationToken=next%20token')));
});

for (const type of ['atlassian', 'slack'] as const) {
  test(`${type}: SCIM pagination, direct memberships, write marker and credential isolation`, async () => {
    let marked = false;
    const transport: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer secret');
      assert.equal(init?.redirect, 'error');
      if (init?.method === 'PATCH') {
        assert.equal(marked, true);
        const body = JSON.parse(String(init.body));
        assert.equal(body.Operations[0].op, 'replace');
        return new Response(null, { status: 204 });
      }
      return json({
        totalResults: 1,
        startIndex: 1,
        Resources: url.pathname.endsWith('/Users')
          ? [{ id: 'u', userName: 'alice', active: true }]
          : [{ id: 'g', displayName: 'Developers', members: [{ value: 'u' }] }],
      });
    };
    const connector = createConnector(type, config(type), { ...context, transport });
    assert.deepEqual((await collectInventory(connector)).memberships, [
      { account: 'u', authorization: 'g' },
    ]);
    await connector.provision({
      action: 'disable',
      externalId: 'u',
      attributes: {},
      beforeSend: async () => {
        marked = true;
      },
    });
    await assert.rejects(
      connector.provision({
        action: 'disable',
        accountType: 'service',
        externalId: 'u',
        attributes: {},
      }),
      /Unknown provisioning object type/,
    );
  });
}

test('AWS uses cursor pages and per-user filtered group reads, never empty group members as evidence', async () => {
  const calls: URL[] = [];
  const transport: typeof fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    assert.ok(url.searchParams.has('cursor'));
    if (url.pathname.endsWith('/Users'))
      return url.searchParams.get('cursor') === 'next'
        ? json({ Resources: [{ id: 'u2', userName: 'b' }] })
        : json({ Resources: [{ id: 'u1', userName: 'a' }], nextCursor: 'next' });
    return json({ Resources: [{ id: 'g', displayName: 'Developers', members: [] }] });
  };
  const snapshot = await collectInventory(
    createConnector('aws-identity-center', config('aws-identity-center'), {
      ...context,
      transport,
    }),
  );
  assert.equal(snapshot.accounts.length, 2);
  assert.equal(snapshot.memberships.length, 2);
  assert.equal(calls.filter((url) => url.searchParams.has('filter')).length, 2);
});

test('AWS repeated cursor aborts; updates and removals use provider-specific payloads and write markers', async () => {
  const cfg = config('aws-identity-center');
  await assert.rejects(
    collectInventory(
      createConnector('aws-identity-center', cfg, {
        ...context,
        transport: async () => json({ Resources: [], nextCursor: 'same' }),
      }),
    ),
    /repeated/,
  );
  let marker = 0;
  const bodies: any[] = [];
  const connector = createConnector('aws-identity-center', cfg, {
    ...context,
    transport: async (_input, init) => {
      assert.equal(marker, bodies.length + 1);
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 204 });
    },
  });
  for (const action of ['disable', 'unassign'] as const)
    await connector.provision({
      action,
      externalId: 'u',
      entitlementId: 'g',
      attributes: {},
      beforeSend: async () => {
        marker++;
      },
    });
  assert.deepEqual(bodies[0].Operations, [{ op: 'replace', path: 'active', value: false }]);
  assert.deepEqual(bodies[1].Operations, [
    { op: 'remove', path: 'members', value: [{ value: 'u' }] },
  ]);
});

test('LDAP requires operator approval; paged inventory normalizes binary IDs and always closes the session', async () => {
  const previous = process.env.LDAP_ALLOWED_ENDPOINTS;
  const cfg = config('ldap');
  delete process.env.LDAP_ALLOWED_ENDPOINTS;
  assert.throws(() => new LdapConnector(cfg, context), /operator must approve/);
  process.env.LDAP_ALLOWED_ENDPOINTS = cfg.settings.url;
  let closed = false,
    fail = false;
  const client: DirectoryClient = {
    async bind(dn, password) {
      assert.equal(dn, cfg.settings.bindDn);
      assert.equal(password, 'secret');
    },
    async *searchPaginated(base) {
      if (fail) throw new Error('private LDAP diagnostic');
      yield {
        searchEntries:
          base === cfg.settings.usersBase
            ? [
                {
                  dn: 'uid=alice,ou=people,dc=example',
                  entryUUID: Buffer.from([1, 2]),
                  uid: 'alice',
                  mail: 'alice@example.test',
                },
              ]
            : [
                {
                  dn: 'cn=dev,ou=groups,dc=example',
                  entryUUID: 'g',
                  cn: 'Developers',
                  member: ['UID=alice,ou=people,dc=example'],
                },
              ],
        searchReferences: [],
      };
    },
    async unbind() {
      closed = true;
    },
  };
  try {
    const connector = new LdapConnector(cfg, context, () => client);
    const snapshot = await collectInventory(connector);
    assert.equal(snapshot.accounts[0].externalId, 'AQI');
    assert.deepEqual(snapshot.memberships, [{ account: 'AQI', authorization: 'g' }]);
    assert.equal(closed, true);
    closed = false;
    fail = true;
    await assert.rejects(collectInventory(connector), /LDAP bind or search failed/);
    assert.equal(closed, true);
    await assert.rejects(
      connector.provision({ action: 'delete', externalId: 'u', attributes: {} }),
      /read-only/,
    );
  } finally {
    if (previous === undefined) delete process.env.LDAP_ALLOWED_ENDPOINTS;
    else process.env.LDAP_ALLOWED_ENDPOINTS = previous;
  }
});

test('sources reject malformed collections, missing pages, HTTP failures and oversized reports', async () => {
  for (const response of [
    () => json({ message: 'not a report' }),
    () => json({ Report_Entry: [{ Employee_ID: '1' }] }),
    () => new Response(null, { status: 429 }),
    () => json({ Report_Entry: [], padding: 'x'.repeat(1024 * 1024) }),
  ]) {
    await assert.rejects(
      collectInventory(
        createConnector('workday', config('workday'), {
          ...context,
          transport: async () => response(),
        }),
      ),
    );
  }
  await assert.rejects(
    collectInventory(
      createConnector('bamboohr', config('bamboohr'), {
        ...context,
        transport: async () => json({ data: [], meta: { total: 1 } }),
      }),
    ),
    /Incomplete/,
  );
  for (const type of ['workday', 'successfactors'] as const) {
    const cfg = config(type);
    cfg.settings.baseUrl = 'http://169.254.169.254/internal';
    assert.throws(() => createConnector(type, cfg, context), /public HTTPS/);
  }
});

test('LDAP rejects referrals and truncated AD membership instead of returning an incomplete snapshot', async () => {
  const previous = process.env.LDAP_ALLOWED_ENDPOINTS;
  const cfg = config('ldap');
  process.env.LDAP_ALLOWED_ENDPOINTS = cfg.settings.url;
  try {
    for (const page of [
      { searchEntries: [], searchReferences: ['ldaps://other.example.test:636'] },
      {
        searchEntries: [{ dn: 'cn=g,dc=example', 'member;range=0-1499': ['uid=u,dc=example'] }],
        searchReferences: [],
      },
    ]) {
      let closed = false;
      const client: DirectoryClient = {
        bind: async () => undefined,
        unbind: async () => {
          closed = true;
        },
        async *searchPaginated() {
          yield page;
        },
      };
      await assert.rejects(
        collectInventory(new LdapConnector(cfg, context, () => client)),
        /incomplete|ranged/,
      );
      assert.equal(closed, true);
    }
  } finally {
    if (previous === undefined) delete process.env.LDAP_ALLOWED_ENDPOINTS;
    else process.env.LDAP_ALLOWED_ENDPOINTS = previous;
  }
});

test('every built-in definition uses the same metadata, validator and factory contract', async () => {
  const { connectorManifests, connectorTypes, selectableConnectorManifests } = await import(
    '../../src/modules/applications/connectors/definitions/catalog'
  );
  const configurations: Record<string, unknown> = {
    csv: { delimiter: ',', idColumn: 'id', usernameColumn: 'username' },
    entra: {
      directoryId: '11111111-1111-1111-1111-111111111111',
      clientId: '22222222-2222-2222-2222-222222222222',
      userProperties: [],
      groupProperties: [],
    },
    scim: {
      baseUrl: 'https://example.test/scim/v2',
      auth: 'bearer',
      usersPath: 'Users',
      groupsPath: 'Groups',
      pageSize: 100,
      aggregateGroups: true,
    },
    webservices: { baseUrl: 'https://example.test/api', auth: 'bearer', operations: {} },
    platform: {},
  };
  const previous = process.env.LDAP_ALLOWED_ENDPOINTS;
  process.env.LDAP_ALLOWED_ENDPOINTS = 'ldaps://directory.example.test:636';
  try {
    assert.equal(new Set(connectorTypes).size, connectorTypes.length);
    assert.deepEqual(Object.keys(connectorRegistry).sort(), [...connectorTypes].sort());
    assert.ok(!selectableConnectorManifests.some((m) => m.id === 'platform'));
    for (const manifest of connectorManifests) {
      const value = configurations[manifest.id] ?? config(manifest.id as SettingsConnectorType);
      const registration = connectorRegistry[manifest.id];
      assert.strictEqual(registration.manifest, manifest);
      registration.validate(value);
      const instance = registration.create(value, context);
      assert.deepEqual(instance.definition, registration.definition);
      assert.throws(() => registration.create(null, context));
      assert.throws(() => registration.validate({ unexpectedField: 'not accepted' }));
    }
    assert.throws(() => createConnector('__proto__' as any, {}, context), /Unsupported connector/);
    assert.throws(() => validateConfig('constructor' as any, {}), /Unsupported connector/);
  } finally {
    if (previous === undefined) delete process.env.LDAP_ALLOWED_ENDPOINTS;
    else process.env.LDAP_ALLOWED_ENDPOINTS = previous;
  }
});
