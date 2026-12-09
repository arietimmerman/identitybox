import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { createConnector } from '../support/production-connector';
import { collectInventory } from '../support/collect-inventory';
import {
  settingsDefaults,
  connectorManifest,
  type SettingsConnectorType,
} from '../../src/modules/applications/connectors/definitions/catalog';
import { validateConfig } from '../../src/modules/applications/connectors/connectors.registry';
import type { ProvisionCommand } from '../../src/modules/applications/connectors/basic.connector';

const types = [
  'salesforce',
  'servicenow',
  'box',
  'dropbox-business',
  'zendesk',
  'freshservice',
  'smartsheet',
  'webex',
  'snowflake',
  'tableau-cloud',
] as const;
const context = { tenant: 'tenant-a', actor: 'admin-a', secret: 'test-token' };
const json = (body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { headers });
const empty = () => new Response(null, { status: 204 });
function config(type: SettingsConnectorType) {
  const c = settingsDefaults(type);
  if (type === 'webex') c.settings.organizationId = 'org-1';
  return c;
}
const createAttributes: Record<string, Record<string, unknown>> = {
  salesforce: {
    Username: 'new@example.test',
    Email: 'new@example.test',
    LastName: 'Doe',
    Alias: 'jdoe',
    TimeZoneSidKey: 'Europe/Amsterdam', // gitleaks:allow -- Salesforce timezone fixture
    LocaleSidKey: 'en_US',
    EmailEncodingKey: 'UTF-8',
    LanguageLocaleKey: 'en_US',
    ProfileId: 'profile-1',
  },
  servicenow: { user_name: 'new@example.test' },
  box: { login: 'new@example.test', name: 'John Doe' },
  zendesk: { email: 'new@example.test', name: 'John Doe' },
  freshservice: { email: 'new@example.test', first_name: 'John' },
  smartsheet: { email: 'new@example.test' },
  webex: { emails: ['new@example.test'] },
  snowflake: { userName: 'new@example.test' },
  'tableau-cloud': { userName: 'new@example.test' },
};
const updateAttributes: Record<string, Record<string, unknown>> = {
  salesforce: { Title: 'Engineer' },
  servicenow: { title: 'Engineer' },
  box: { name: 'John Doe' },
  zendesk: { name: 'John Doe' },
  freshservice: { first_name: 'John' },
  smartsheet: { firstName: 'John' },
  webex: { displayName: 'John Doe' },
  snowflake: { displayName: 'John Doe' },
  'tableau-cloud': { siteRoles: ['Viewer'] },
};

for (const type of types) {
  test(`${type}: catalog, complete inventory, credentials, supported writes and independent evidence`, async () => {
    const requests: { path: string; method: string; body: any }[] = [];
    const writes: typeof requests = [];
    let marked = false;
    const userId = type === 'salesforce' ? '005user1' : 'u1';
    const transport: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const path = url.pathname;
      requests.push({ path, method, body });
      assert.equal(init?.redirect, 'error');
      assert.equal(
        new Headers(init?.headers).get('authorization'),
        type === 'freshservice'
          ? `Basic ${Buffer.from('test-token:X').toString('base64')}`
          : 'Bearer test-token',
      );
      const read =
        method === 'GET' || (type === 'dropbox-business' && /\/(list|continue)(_v2)?$/.test(path));
      if (!read) {
        assert.ok(marked, 'write marker must precede write');
        marked = false;
        writes.push({ path, method, body });
        if (method === 'POST' && !/(memberships|GroupMember|grmember|suspend)/.test(path)) {
          if (type === 'salesforce') return json({ id: 'created', success: true, errors: [] });
          if (type === 'servicenow') return json({ result: { sys_id: 'created' } });
          if (type === 'zendesk') return json({ user: { id: 'created' } });
          if (type === 'freshservice') return json({ agent: { id: 'created' } });
          if (type === 'smartsheet') return json({ resultCode: 0, result: { id: 'created' } });
          return json({ id: 'created' });
        }
        if (type === 'smartsheet') return json({ resultCode: 0, result: { id: 'u1' } });
        return empty();
      }
      if (type === 'snowflake' || type === 'tableau-cloud') {
        if (path.endsWith('/Groups/g1')) return json({ id: 'g1', members: [{ value: 'u1' }] });
        const users = path.endsWith('/Users');
        const index = Number(url.searchParams.get('startIndex') ?? 1);
        let all = users
          ? [
              { id: 'u1', userName: 'one@example.test', active: true },
              { id: 'u2', userName: 'two@example.test', active: false },
            ]
          : [{ id: 'g1', displayName: 'Engineers', members: [] }];
        return json({
          Resources: (url.searchParams.has('filter') ? all.slice(0, 1) : all).slice(
            index - 1,
            index,
          ),
          totalResults: url.searchParams.has('filter') ? 1 : all.length,
          startIndex: index,
          itemsPerPage: 1,
        });
      }
      if (type === 'salesforce') {
        const query = url.searchParams.get('q') ?? '';
        const records = query.includes('FROM GroupMember')
          ? [{ Id: 'm1', UserOrGroupId: '005user1' }]
          : query.includes('FROM Group')
            ? [{ Id: 'g1', Name: 'Engineering' }]
            : [{ Id: '005user1', Username: 'one@example.test', IsActive: true }];
        return json({ records, totalSize: records.length, done: true });
      }
      if (type === 'servicenow') {
        const records = path.endsWith('/sys_user_grmember')
          ? [{ sys_id: 'm1', user: 'u1' }]
          : path.endsWith('/sys_user_group')
            ? [{ sys_id: 'g1', name: 'Engineering' }]
            : [{ sys_id: 'u1', user_name: 'one@example.test', active: 'true' }];
        return json({ result: records }, { 'x-total-count': '1' });
      }
      if (type === 'box')
        return json({
          entries: path.endsWith('/memberships')
            ? [{ id: 'm1', user: { id: 'u1' } }]
            : path.endsWith('/groups')
              ? [{ id: 'g1', name: 'Engineering' }]
              : [{ id: 'u1', login: 'one@example.test', status: 'active' }],
          total_count: 1,
          offset: 0,
          limit: 100,
        });
      if (type === 'dropbox-business') {
        if (path.includes('groups/members'))
          return json({ members: [{ profile: { team_member_id: 'u1' } }], has_more: false });
        if (path.includes('/groups/'))
          return json({ groups: [{ group_id: 'g1', group_name: 'Engineering' }], has_more: false });
        return json({
          members: [
            {
              profile: {
                team_member_id: 'u1',
                email: 'one@example.test',
                status: { '.tag': 'active' },
              },
            },
          ],
          has_more: false,
        });
      }
      if (type === 'zendesk' && path.endsWith('/users/search.json'))
        return json({
          users: [{ id: 'u1', email: 'one@example.test', active: true, suspended: false }],
          count: 1,
          next_page: null,
        });
      if (type === 'zendesk')
        return json({
          ...(path.endsWith('/memberships.json')
            ? { group_memberships: [{ id: 'm1', user_id: 'u1' }] }
            : path.endsWith('/groups.json')
              ? { groups: [{ id: 'g1', name: 'Engineering' }] }
              : {
                  users: [{ id: 'u1', email: 'one@example.test', active: true, suspended: false }],
                }),
          meta: { has_more: false },
          links: { next: null },
        });
      if (type === 'freshservice')
        return json(
          path.endsWith('/groups/g1')
            ? { group: { id: 'g1', members: ['u1'] } }
            : path.endsWith('/groups')
              ? { groups: [{ id: 'g1', name: 'Engineering' }] }
              : { agents: [{ id: 'u1', email: 'one@example.test', active: true }] },
        );
      if (type === 'smartsheet') {
        if (path.endsWith('/groups/g1')) return json({ id: 'g1', members: [{ id: 'u1' }] });
        if (/\/users\/u[12]$/.test(path))
          return json({ id: path.split('/').at(-1), email: 'two@example.test' });
        return json({
          data: path.endsWith('/groups')
            ? [{ id: 'g1', name: 'Engineering' }]
            : [{ id: 'u1', email: 'one@example.test', status: 'ACTIVE' }],
          pageNumber: 1,
          totalPages: 1,
          totalCount: 1,
        });
      }
      if (type === 'webex') {
        if (path.endsWith('/people/u1'))
          return json({
            id: 'u1',
            orgId: 'org-1',
            emails: ['one@example.test'],
            licenses: ['g1'],
            roles: ['admin'],
            loginEnabled: true,
          });
        return json({
          items: path.endsWith('/licenses')
            ? [{ id: 'g1', name: 'Meetings' }]
            : [
                {
                  id: 'u1',
                  orgId: 'org-1',
                  emails: ['one@example.test'],
                  loginEnabled: true,
                  licenses: ['g1'],
                },
              ],
        });
      }
      throw new Error(`Unhandled fixture ${path}`);
    };
    const c = config(type);
    validateConfig(type, c);
    const connector = createConnector(type, c, { ...context, transport });
    const inventory = await collectInventory(connector);
    assert.equal(inventory.accounts[0].status, 'active');
    assert.equal(inventory.authorizations.length, 1);
    assert.deepEqual(inventory.memberships, [{ account: userId, authorization: 'g1' }]);
    const sample = await connector.sampleAccounts();
    assert.ok(sample.length >= 1);
    if (connector.canReadMembership) {
      assert.equal(await connector.readMembership(userId, 'g1'), true);
      assert.equal(await connector.readMembership('missing', 'g1'), false);
    }
    if (connector.canFindAccount)
      assert.equal(await connector.findAccount('one@example.test'), userId);
    for (const action of [
      'create',
      'update',
      'enable',
      'disable',
      'delete',
      'assign',
      'unassign',
    ] as const) {
      const c: ProvisionCommand = {
        action,
        externalId: action === 'create' ? null : action === 'assign' ? 'u2' : userId,
        entitlementId: 'g1',
        attributes:
          action === 'create'
            ? (createAttributes[type] ?? {})
            : action === 'update'
              ? (updateAttributes[type] ?? {})
              : {},
        beforeSend: async () => {
          marked = true;
        },
      };
      const before = writes.length;
      if (!connector.supports(action)) {
        await assert.rejects(connector.provision(c), /does not support/);
        assert.equal(writes.length, before);
        continue;
      }
      const result = await connector.provision(c);
      assert.equal(writes.length, before + 1, action);
      assert.equal(marked, false);
      if (action === 'create') assert.equal(result?.id, 'created');
      if (type === 'salesforce' && action === 'disable')
        assert.deepEqual(writes.at(-1)?.body, { IsActive: false });
      if (type === 'dropbox-business' && action === 'disable')
        assert.equal(writes.at(-1)?.body.wipe_data, false);
      if (type === 'webex' && action === 'disable') {
        assert.deepEqual(writes.at(-1)?.body.licenses, ['g1']);
        assert.deepEqual(writes.at(-1)?.body.roles, ['admin']);
        assert.equal(writes.at(-1)?.body.loginEnabled, false);
      }
      if (type === 'tableau-cloud' && action === 'unassign')
        assert.deepEqual(writes.at(-1)?.body.Operations, [
          { op: 'remove', path: 'members', value: [{ value: 'u1' }] },
        ]);
    }
    assert.equal(connector.definition.id, type);
    assert.equal(connector.supports('create', 'service'), false);
    assert.throws(() => validateConfig(type, { ...c, version: 2 }));
    assert.throws(() =>
      validateConfig(type, { ...c, settings: { ...c.settings, password: 'leak' } }),
    );
  });
  test(`${type}: provider errors and malformed collections never become an empty inventory`, async () => {
    for (const response of [
      () => json({ error: 'not permitted' }),
      () => json({ unexpected: [] }),
      () => Response.json({}, { status: 403 }),
    ]) {
      const c = createConnector(type, config(type), {
        ...context,
        transport: async () => response(),
      });
      await assert.rejects(collectInventory(c));
    }
  });
}

test('provider endpoint settings reject foreign destinations before credentials are used', () => {
  for (const type of types) {
    const c = config(type);
    if (!Object.hasOwn(c.settings, 'baseUrl')) continue;
    c.settings.baseUrl = 'https://attacker.example.test';
    assert.throws(() => validateConfig(type, c));
  }
});

test('Salesforce follows root-relative query locators and rejects foreign continuations', async () => {
  let escape = false,
    calls = 0;
  const transport: typeof fetch = async (input) => {
    calls++;
    const u = new URL(String(input));
    if (u.pathname.endsWith('/query'))
      return json({
        records: [{ Id: '005a', Username: 'a', IsActive: true }],
        done: false,
        totalSize: 2,
        nextRecordsUrl: escape
          ? 'https://attacker.example.test/page'
          : '/services/data/v62.0/query/next',
      });
    assert.equal(u.pathname, '/services/data/v62.0/query/next');
    return json({
      records: [{ Id: '005b', Username: 'b', IsActive: false }],
      done: true,
      totalSize: 2,
    });
  };
  const c = createConnector('salesforce', config('salesforce'), { ...context, transport });
  assert.equal(await c.findAccount('b'), '005b');
  escape = true;
  calls = 0;
  await assert.rejects(c.findAccount('b'), /configured base URL/);
  assert.equal(calls, 1);
});

test('Snowflake permits moving totals, retrieves all pages and rejects incomplete pages', async () => {
  let broken = false;
  const transport: typeof fetch = async (input) => {
    const u = new URL(String(input));
    if (u.pathname.includes('Groups')) return json({ Resources: [], totalResults: 0 });
    const start = Number(u.searchParams.get('startIndex'));
    return json({
      Resources: broken ? [] : [{ id: `u${start}`, userName: `user${start}`, active: true }],
      startIndex: start,
      totalResults: start === 1 ? 2 : 3,
    });
  };
  const c = createConnector('snowflake', config('snowflake'), { ...context, transport });
  assert.equal((await collectInventory(c)).accounts.length, 3);
  broken = true;
  await assert.rejects(collectInventory(c), /Incomplete/);
});

test('Zendesk continuation is confined to its instance and repeated cursors fail', async () => {
  let path = 'https://attacker.example.test/users';
  let calls = 0;
  const transport: typeof fetch = async () => {
    calls++;
    return json({
      users: [{ id: String(calls), email: `user${calls}`, active: true, suspended: false }],
      meta: { has_more: true },
      links: { next: path },
    });
  };
  const c = createConnector('zendesk', config('zendesk'), { ...context, transport });
  await assert.rejects(collectInventory(c), /configured base URL/);
  assert.equal(calls, 1);
  path = 'https://example.zendesk.com/api/v2/users.json?page[after]=same';
  calls = 0;
  await assert.rejects(collectInventory(c), /repeated/);
  assert.equal(calls, 2);
});

for (const type of ['box', 'dropbox-business', 'freshservice', 'smartsheet', 'webex'] as const) {
  test(`${type}: follows provider pagination rather than importing only the first page`, async () => {
    let reads = 0;
    const transport: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const path = url.pathname;
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (type === 'box') {
        if (path.endsWith('/groups'))
          return json({ entries: [], offset: 0, limit: 100, total_count: 0 });
        reads++;
        assert.equal(url.searchParams.get('usemarker'), 'true');
        assert.equal(url.searchParams.has('offset'), false);
        return json({
          entries: [{ id: `u${reads}`, login: `user${reads}`, status: 'active' }],
          next_marker: reads === 1 ? 'next' : null,
        });
      }
      if (type === 'dropbox-business') {
        if (path.includes('/groups/')) return json({ groups: [], has_more: false });
        reads++;
        if (reads === 2) {
          assert.ok(path.endsWith('/members/list/continue_v2'));
          assert.equal(body.cursor, 'next');
        }
        return json({
          members: [
            {
              profile: {
                team_member_id: `u${reads}`,
                email: `user${reads}`,
                status: { '.tag': 'active' },
              },
            },
          ],
          has_more: reads === 1,
          cursor: 'next',
        });
      }
      if (type === 'freshservice') {
        if (path.endsWith('/groups')) {
          assert.equal(url.searchParams.get('workspace_id'), '1');
          return json({ groups: [] });
        }
        reads++;
        assert.equal(url.searchParams.get('page'), String(reads));
        return json({
          agents: Array.from({ length: reads === 1 ? 100 : 1 }, (_, i) => ({
            id: String((reads - 1) * 100 + i),
            email: `user${reads}-${i}`,
            active: true,
          })),
        });
      }
      if (type === 'smartsheet') {
        if (path.endsWith('/groups'))
          return json({ data: [], pageNumber: 1, totalPages: 0, totalCount: 0 });
        reads++;
        assert.equal(url.searchParams.get('page'), String(reads));
        return json({
          data: [{ id: `u${reads}`, email: `user${reads}`, status: 'ACTIVE' }],
          pageNumber: reads,
          totalPages: 2,
          totalCount: 2,
        });
      }
      if (path.endsWith('/licenses')) return json({ items: [] });
      reads++;
      return json(
        {
          items: [
            {
              id: `u${reads}`,
              emails: [`user${reads}`],
              orgId: 'org-1',
              loginEnabled: true,
              licenses: [],
            },
          ],
        },
        reads === 1
          ? { link: '<https://webexapis.com/v1/people?orgId=org-1&cursor=next>; rel="next"' }
          : {},
      );
    };
    const inventory = await collectInventory(
      createConnector(type, config(type), { ...context, transport }),
    );
    assert.equal(reads, 2);
    assert.equal(inventory.accounts.length, type === 'freshservice' ? 101 : 2);
  });
}

test('ServiceNow continues after ACL-short pages and requires total-count evidence', async () => {
  let missingCount = false;
  const offsets: string[] = [];
  const transport: typeof fetch = async (input) => {
    const url = new URL(String(input));
    if (!url.pathname.endsWith('/sys_user')) return json({ result: [] }, { 'x-total-count': '0' });
    const offset = url.searchParams.get('sysparm_offset')!;
    offsets.push(offset);
    return json(
      { result: [{ sys_id: `u${offset}`, user_name: `user${offset}`, active: 'true' }] },
      missingCount ? {} : { 'x-total-count': '101' },
    );
  };
  const c = createConnector('servicenow', config('servicenow'), { ...context, transport });
  assert.equal((await collectInventory(c)).accounts.length, 2);
  assert.deepEqual(offsets, ['0', '100']);
  missingCount = true;
  await assert.rejects(collectInventory(c), /total count/);
});

test('provider-specific evidence failures abort, including Smartsheet success-status errors', async () => {
  const c = createConnector('smartsheet', config('smartsheet'), {
    ...context,
    transport: async () => json({ resultCode: 5, message: 'failure' }),
  });
  await assert.rejects(
    c.provision({ action: 'update', externalId: 'u1', attributes: { firstName: 'John' } }),
    /did not succeed/,
  );
  const webex = createConnector('webex', config('webex'), {
    ...context,
    transport: async () =>
      json({
        items: [{ id: 'u1', emails: ['one@example.test'], orgId: 'another-org', licenses: [] }],
      }),
  });
  await assert.rejects(webex.sampleAccounts(), /organization mismatch/);
  for (const type of ['snowflake', 'tableau-cloud'] as const) {
    const scim = createConnector(type, config(type), {
      ...context,
      transport: async () => json({ id: 'g1' }),
    });
    await assert.rejects(scim.readMembership('u1', 'g1'), /membership evidence/);
  }
});
