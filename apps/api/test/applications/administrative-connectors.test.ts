import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import 'reflect-metadata';
import { createConnector } from '../support/production-connector';
import { collectInventory } from '../support/collect-inventory';
import {
  connectorManifest,
  settingsDefaults,
  type SettingsConnectorType,
} from '../../src/modules/applications/connectors/definitions/catalog';
import { validateConfig } from '../../src/modules/applications/connectors/connectors.registry';
import type { ProvisionCommand } from '../../src/modules/applications/connectors/basic.connector';

const types = [
  'adobe',
  'aws-iam',
  'bitwarden',
  'duo',
  'meraki',
  'databricks',
  'docusign',
  'elasticsearch',
  'grafana',
  'jamf-pro',
  'jumpcloud',
  'keeper',
  'lucid',
  'monday',
  'mongodb-atlas',
  'new-relic',
  'onelogin',
  'pagerduty',
  'pingone',
  'splunk',
] as const;
const scim = new Set<string>(['databricks', 'docusign', 'keeper', 'lucid', 'monday', 'new-relic']);
const json = (body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { headers });
const context = { tenant: 'tenant-a', actor: 'admin-a', secret: 'synthetic-token' };
const credentials = JSON.stringify({
  clientId: 'client',
  clientSecret: 'synthetic-secret',
  integrationKey: 'integration',
  secretKey: 'synthetic-secret',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'synthetic-secret',
});
const user = {
  id: '1',
  userName: 'john@example.test',
  email: 'john@example.test',
  username: 'john@example.test',
  name: 'John Doe',
  active: true,
  metadata: {},
  enabled: true,
  role_ids: [1],
};
const group = { id: '1', name: 'Engineers', displayName: 'Engineers', members: [{ value: '1' }] };
const attributes: Record<string, Record<string, unknown>> = {
  meraki: { email: 'new@example.test', name: 'Jane Doe', orgAccess: 'read-only' },
  elasticsearch: { username: 'new@example.test', email: 'new@example.test' },
  jumpcloud: { username: 'new@example.test', email: 'new@example.test' },
  duo: { username: 'new@example.test' },
  onelogin: { email: 'new@example.test', username: 'new@example.test' },
  pingone: { username: 'new@example.test', population: { id: 'population-1' } },
};

function fixture(type: (typeof types)[number]) {
  const config = settingsDefaults(type);
  const calls: { url: URL; method: string; body: any; headers: Headers }[] = [];
  let marked = false,
    membership = true,
    mode: 'normal' | 'malformed' | 'denied' | 'throttle' = 'normal';
  const xml = (action: string, data: string) =>
    new Response(
      `<${action}Response xmlns="https://iam.amazonaws.com/doc/2010-05-08/"><${action}Result>${data}</${action}Result><ResponseMetadata><RequestId>synthetic</RequestId></ResponseMetadata></${action}Response>`,
      { headers: { 'content-type': 'text/xml' } },
    );
  const awsUser =
    '<member><UserName>john</UserName><UserId>1</UserId><Arn>arn:aws:iam::123456789012:user/john</Arn><CreateDate>2026-01-01T00:00:00Z</CreateDate><Path>/</Path></member>';
  const awsGroup =
    '<Group><GroupName>Engineers</GroupName><GroupId>1</GroupId><Arn>arn:aws:iam::123456789012:group/Engineers</Arn><CreateDate>2026-01-01T00:00:00Z</CreateDate><Path>/</Path></Group>';
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input)),
      method = init?.method ?? 'GET',
      headers = new Headers(init?.headers);
    assert.equal(init?.redirect, 'error');
    assert.ok(init?.signal);
    const raw = init?.body ? String(init.body) : '';
    let body: any;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      body = raw;
    }
    calls.push({ url, method, body, headers });
    if (/\/token$/.test(url.pathname)) {
      assert.equal(method, 'POST');
      return json({ access_token: 'access' });
    }
    if (mode === 'denied') return new Response(null, { status: 403 });
    if (mode === 'throttle')
      return new Response(null, { status: 429, headers: { 'retry-after': '1' } });
    if (mode === 'malformed') return json({ unexpected: true });
    const p = url.pathname;
    const awsAction = type === 'aws-iam' ? new URLSearchParams(raw).get('Action') : null;
    const write =
      type === 'aws-iam'
        ? ['AddUserToGroup', 'RemoveUserFromGroup'].includes(awsAction!)
        : method !== 'GET';
    if (type === 'duo') {
      const params = new URLSearchParams(raw || url.search);
      const enc = (v: string) =>
        encodeURIComponent(v).replace(
          /[!'()*]/g,
          (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
        );
      const canonical = [...params]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => enc(k) + '=' + enc(v))
        .join('&');
      const signature = createHmac('sha1', 'synthetic-secret')
        .update([headers.get('date'), method, url.hostname, p, canonical].join('\n'))
        .digest('hex');
      assert.equal(
        headers.get('authorization'),
        'Basic ' + Buffer.from('integration:' + signature).toString('base64'),
      );
    }
    if (type === 'aws-iam') assert.match(headers.get('authorization') ?? '', /^AWS4-HMAC-SHA256 /);
    if (write) {
      assert.ok(marked, `${type}: writes require the durable marker`);
      marked = false;
      if (type === 'adobe') return json({ result: 'success', completed: 1, notCompleted: 0 });
      if (type === 'aws-iam') return xml(awsAction!, '');
      if (type === 'duo') return json({ stat: 'OK', response: { user_id: 'created' } });
      if (type === 'jumpcloud') return json({ _id: 'created' });
      if (method === 'POST' && !/\/users$/.test(p) && scim.has(type))
        return json({ id: 'created' });
      return json({ id: 'created' });
    }
    if (scim.has(type)) {
      if (/\/Groups\/1$/.test(p))
        return json({ ...group, members: membership ? [{ value: '1' }] : [] });
      return json({
        Resources: p.endsWith('/Users') ? [user] : [group],
        totalResults: 1,
        startIndex: 1,
      });
    }
    switch (type) {
      case 'adobe':
        return json(
          p.includes('/groups/')
            ? { groups: [{ groupName: 'Engineers' }], lastPage: true }
            : {
                users:
                  membership || !p.endsWith('/Engineers')
                    ? [{ ...user, groups: ['Engineers'], status: 'active' }]
                    : [],
                lastPage: true,
              },
        );
      case 'aws-iam':
        if (awsAction === 'ListUsers')
          return xml(awsAction, `<Users>${awsUser}</Users><IsTruncated>false</IsTruncated>`);
        if (awsAction === 'ListGroups')
          return xml(
            awsAction,
            `<Groups>${awsGroup.replace('<Group>', '<member>').replace('</Group>', '</member>')}</Groups><IsTruncated>false</IsTruncated>`,
          );
        return xml(
          awsAction!,
          `${awsGroup}<Users>${membership ? awsUser : ''}</Users><IsTruncated>false</IsTruncated>`,
        );
      case 'bitwarden':
        if (p.endsWith('/member-ids')) return json(membership ? ['1', 'unrelated'] : ['unrelated']);
        return json({
          data: p.endsWith('/members') ? [{ ...user, status: 2 }] : [group],
          continuationToken: null,
        });
      case 'duo':
        return json({
          stat: 'OK',
          metadata: { total_objects: 1 },
          response: p.endsWith('/groups')
            ? [{ group_id: '1', name: 'Engineers' }]
            : membership || !p.includes('/groups/')
              ? [{ ...user, user_id: '1', status: 'active' }]
              : [],
        });
      case 'meraki':
        return json([
          { ...user, orgAccess: 'read-only', networks: [{ id: 'network-1', access: 'read-only' }] },
        ]);
      case 'elasticsearch':
        return json(
          p.endsWith('/role')
            ? { Engineers: { cluster: [] }, unrelated: { cluster: [] } }
            : {
                [user.email]: {
                  ...user,
                  roles: membership ? ['Engineers', 'unrelated'] : ['unrelated'],
                },
              },
        );
      case 'grafana':
        if (p.endsWith('/api/org')) return json({ id: 1 });
        if (p.endsWith('/api/org/users')) return json([{ ...user, userId: 1 }]);
        if (p.endsWith('/search')) return json({ totalCount: 1, teams: [group] });
        return json(membership ? [{ userId: 1 }] : []);
      case 'jamf-pro':
        return json(
          p.endsWith('/accounts')
            ? {
                accounts: {
                  users: [user],
                  groups: [group, { id: 'unrelated', name: 'Unrelated' }],
                },
              }
            : {
                account: {
                  ...user,
                  enabled: 'Enabled',
                  password: 'redacted',
                  groups: membership ? [group, { id: 'unrelated' }] : [{ id: 'unrelated' }],
                },
              },
        );
      case 'jumpcloud':
        if (p.endsWith('/systemusers'))
          return json(
            { results: [{ ...user, _id: '1', suspended: false }] },
            { 'total-count': '1' },
          );
        if (p.endsWith('/members'))
          return json(membership ? [{ id: '1', type: 'user' }] : [], {
            'total-count': membership ? '1' : '0',
          });
        if (p.endsWith('/usergroups')) return json([group], { 'total-count': '1' });
        return json(group);
      case 'mongodb-atlas':
        return json({
          results: p.endsWith('/users')
            ? [
                {
                  ...user,
                  orgMembershipStatus: 'ACTIVE',
                  teamIds: membership ? ['1'] : [],
                  roles: { orgRoles: ['ORG_MEMBER'] },
                },
              ]
            : [group],
          totalCount: 1,
        });
      case 'onelogin':
        if (/\/users\/1$/.test(p)) return json({ ...user, role_ids: membership ? [1] : [] });
        return json(
          p.endsWith('/users')
            ? [{ ...user, status: 1, role_ids: membership ? [1] : [] }]
            : [group],
        );
      case 'pagerduty':
        return json(
          p.endsWith('/members')
            ? { members: membership ? [{ user: { id: '1' } }] : [], more: false }
            : p.endsWith('/users')
              ? { users: [user], more: false }
              : { teams: [group], more: false },
        );
      case 'pingone':
        return json(
          p.includes('/memberOfGroups')
            ? {
                _embedded: { groupMemberships: membership ? [{ id: '1', type: 'DIRECT' }] : [] },
                _links: {},
              }
            : p.endsWith('/users')
              ? { _embedded: { users: [user] }, _links: {} }
              : p.endsWith('/groups')
                ? { _embedded: { groups: [group] }, _links: {} }
                : group,
        );
      case 'splunk':
        if (p.includes('/authorization/'))
          return json({
            entry: [
              { name: 'Engineers', content: {} },
              { name: 'unrelated', content: {} },
            ],
            paging: { total: 2 },
          });
        return json({
          entry: [
            {
              name: p.includes('/authorization/') ? 'Engineers' : '1',
              content: p.includes('/authorization/')
                ? {}
                : {
                    email: user.email,
                    type: 'Splunk',
                    roles: membership ? ['Engineers', 'unrelated'] : ['unrelated'],
                    password: 'redacted',
                  },
            },
          ],
          paging: { total: 1 },
        });
    }
    throw new Error('Unmatched provider fixture');
  };
  return {
    config,
    calls,
    transport,
    secret: ['aws-iam', 'duo', 'bitwarden', 'jamf-pro', 'mongodb-atlas', 'onelogin'].includes(type)
      ? credentials
      : context.secret,
    mark: async () => {
      marked = true;
    },
    setMembership: (v: boolean) => (membership = v),
    setMode: (v: typeof mode) => (mode = v),
  };
}

for (const type of types) {
  test(`${type}: inventory, capability boundaries, credentials and provider writes`, async () => {
    const f = fixture(type),
      c = createConnector(type, f.config, { ...context, secret: f.secret, transport: f.transport });
    validateConfig(type, f.config);
    const inventory = await collectInventory(c);
    assert.equal(inventory.accounts.length, 1);
    assert.ok(inventory.authorizations.length >= 1);
    assert.ok(inventory.memberships.length >= 1);
    assert.equal(
      JSON.stringify(inventory).includes('redacted'),
      false,
      'never import password fields',
    );
    assert.equal((await c.sampleAccounts()).length, 1);
    const userId = ['adobe', 'elasticsearch'].includes(type) ? user.email : '1';
    const entitlement =
      type === 'adobe' || type === 'elasticsearch' || type === 'splunk' ? 'Engineers' : '1';
    if (c.canReadMembership) {
      assert.equal(await c.readMembership(userId, entitlement), true);
      f.setMembership(false);
      assert.equal(await c.readMembership(userId, entitlement), false);
      f.setMembership(true);
    }
    if (c.canFindAccount) assert.ok(await c.findAccount(user.email));
    for (const action of [
      'create',
      'update',
      'enable',
      'disable',
      'assign',
      'unassign',
      'delete',
    ] as const) {
      const before = f.calls.length;
      const attrs =
        action === 'create'
          ? scim.has(type)
            ? { userName: 'new@example.test' }
            : (attributes[type] ?? {})
          : action === 'update'
            ? scim.has(type)
              ? { displayName: 'Jane Doe' }
              : type === 'duo'
                ? { realname: 'Jane Doe' }
                : type === 'jumpcloud'
                  ? { displayname: 'Jane Doe' }
                  : type === 'onelogin'
                    ? { firstname: 'Jane' }
                    : type === 'meraki'
                      ? { name: 'Jane Doe' }
                      : { email: 'jane@example.test' }
            : {};
      const command: ProvisionCommand = {
        action,
        externalId: action === 'create' ? null : userId,
        entitlementId: entitlement,
        attributes: attrs,
        beforeSend: f.mark,
      };
      if (c.supports(action)) {
        const result = await c.provision(command);
        if (action === 'create') assert.equal(result?.id, 'created');
        assert.ok(f.calls.length > before);
      } else {
        await assert.rejects(() => c.provision(command));
        assert.equal(f.calls.length, before, 'unsupported action fails before network');
      }
    }
    assert.equal(c.supports('aggregate', 'custom'), false);
    const bad = {
      ...f.config,
      settings: { ...f.config.settings, baseUrl: 'https://attacker.example/api' },
    };
    if (!['elasticsearch', 'grafana', 'jamf-pro', 'splunk'].includes(type))
      assert.throws(() => validateConfig(type, bad));
    assert.throws(() =>
      validateConfig(type, {
        ...f.config,
        settings: { ...f.config.settings, secret: 'not-allowed' },
      }),
    );
    const withoutSecret = createConnector(type, f.config, {
      ...context,
      secret: '',
      transport: f.transport,
    });
    await assert.rejects(() => collectInventory(withoutSecret));
  });
  for (const failure of ['malformed', 'denied', 'throttle'] as const)
    test(`${type}: ${failure} inventory fails rather than becoming an empty snapshot`, async () => {
      const f = fixture(type);
      f.setMode(failure);
      const c = createConnector(type, f.config, {
        ...context,
        secret: f.secret,
        transport: f.transport,
      });
      await assert.rejects(() => collectInventory(c));
    });
}

for (const type of ['databricks', 'docusign', 'keeper', 'lucid', 'monday', 'new-relic'] as const) {
  test(`${type}: complete multi-page SCIM inventory and repeated pagination failure`, async () => {
    const f = fixture(type);
    let pages = 0;
    const transport: typeof fetch = async (input, init) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith('/Users')) {
        pages++;
        const start = Number(u.searchParams.get('startIndex'));
        return json({
          Resources: [{ ...user, id: String(start) }],
          totalResults: 2,
          startIndex: start,
        });
      }
      return f.transport(input, init);
    };
    const c = createConnector(type, f.config, { ...context, transport });
    const result = await collectInventory(c);
    assert.equal(result.accounts.length, 2);
    assert.equal(pages, 2);
    const malformed = createConnector(type, f.config, {
      ...context,
      transport: async () => json({ Resources: [user], totalResults: 2, startIndex: 1 }),
    });
    await assert.rejects(() => collectInventory(malformed), /page start/);
  });
}

for (const type of [
  'pagerduty',
  'jumpcloud',
  'adobe',
  'bitwarden',
  'mongodb-atlas',
  'onelogin',
  'pingone',
  'duo',
  'splunk',
] as const) {
  test(`${type}: provider pagination reads a short first page without losing the next user`, async () => {
    const f = fixture(type);
    let pages = 0;
    const transport: typeof fetch = async (input, init) => {
      const u = new URL(String(input)),
        p = u.pathname;
      const users =
        type === 'adobe'
          ? p.includes('/users/') && !p.endsWith('/Engineers')
          : type === 'bitwarden'
            ? p.endsWith('/members')
            : type === 'jumpcloud'
              ? p.endsWith('/systemusers')
              : type === 'splunk'
                ? p.endsWith('/authentication/users')
                : p.endsWith('/users') && !p.includes('/teams/') && !p.includes('/groups/');
      if ((init?.method ?? 'GET') === 'GET' && users) {
        const n = ++pages;
        const row = {
          ...user,
          id: String(n),
          _id: String(n),
          user_id: String(n),
          role_ids: [],
          suspended: false,
          status: 'active',
          orgMembershipStatus: 'ACTIVE',
          teamIds: [],
          roles: { orgRoles: [] },
        };
        switch (type) {
          case 'adobe':
            return json({
              users: [{ ...row, email: n === 1 ? user.email : 'jane@example.test' }],
              lastPage: n === 2,
            });
          case 'bitwarden':
            return json({ data: [row], continuationToken: n === 1 ? 'next' : null });
          case 'duo':
            return json({
              stat: 'OK',
              metadata: n === 1 ? { next_offset: 1, total_objects: 2 } : { total_objects: 2 },
              response: [row],
            });
          case 'jumpcloud':
            assert.equal(u.searchParams.get('skip'), String(n - 1));
            return json({ results: [row], totalCount: 2 });
          case 'mongodb-atlas':
            assert.equal(u.searchParams.get('pageNum'), String(n));
            return json({ results: [row], totalCount: 2 });
          case 'onelogin':
            return json(
              [row],
              n === 1 ? { link: `<${u.origin + p}?limit=100&page=2>; rel="next"` } : {},
            );
          case 'pagerduty':
            assert.equal(u.searchParams.get('offset'), String(n - 1));
            return json({ users: [row], more: n === 1 });
          case 'pingone':
            return json({
              _embedded: { users: [row] },
              _links: n === 1 ? { next: { href: u.origin + p + '?cursor=next' } } : {},
            });
          case 'splunk':
            return json({
              entry: [{ name: String(n), content: { type: 'Splunk', roles: [] } }],
              paging: { total: 2 },
            });
        }
      }
      return f.transport(input, init);
    };
    const c = createConnector(type, f.config, { ...context, secret: f.secret, transport });
    assert.equal((await collectInventory(c)).accounts.length, 2);
    assert.equal(pages, 2);
  });
}

for (const type of ['bitwarden', 'elasticsearch', 'jamf-pro', 'splunk'] as const) {
  test(`${type}: membership removal preserves unrelated membership`, async () => {
    const f = fixture(type),
      c = createConnector(type, f.config, { ...context, secret: f.secret, transport: f.transport });
    await c.provision({
      action: 'unassign',
      externalId: type === 'elasticsearch' ? user.email : '1',
      entitlementId: ['splunk', 'elasticsearch'].includes(type) ? 'Engineers' : '1',
      attributes: {},
      beforeSend: f.mark,
    });
    const write = f.calls
      .filter((c) => c.method !== 'GET' && !c.url.pathname.endsWith('/token'))
      .at(-1)!;
    assert.ok(JSON.stringify(write.body).includes('unrelated'));
    if (type === 'elasticsearch') {
      assert.equal(write.body.enabled, true);
      assert.equal(write.body.username, undefined);
    }
  });
}

for (const type of ['grafana', 'elasticsearch', 'jamf-pro', 'splunk'] as const) {
  test(`${type}: self-hosted HTTPS ports and destination validation`, () => {
    const f = fixture(type);
    validateConfig(type, {
      ...f.config,
      settings: { ...f.config.settings, baseUrl: 'https://admin.example.com:8443' },
    });
    for (const endpoint of [
      'http://admin.example.com',
      'https://user:pass@admin.example.com',
      'https://admin.example.com/?token=secret',
      'https://admin.example.com/unrelated',
    ])
      assert.throws(() =>
        validateConfig(type, {
          ...f.config,
          settings: { ...f.config.settings, baseUrl: endpoint },
        }),
      );
  });
}

test('SCIM additions reject password issuance before token exchange or write markers', async () => {
  for (const type of [
    'databricks',
    'docusign',
    'keeper',
    'lucid',
    'monday',
    'new-relic',
  ] as const) {
    const f = fixture(type),
      c = createConnector(type, f.config, { ...context, transport: f.transport });
    for (const action of ['create', 'update'] as const)
      await assert.rejects(
        () =>
          c.provision({
            action,
            externalId: action === 'create' ? null : '1',
            attributes: { userName: user.userName, password: 'not-a-real-password' },
            beforeSend: async () => {
              throw Error('Must not mark invalid writes');
            },
          }),
        /credential attributes/,
      );
    assert.equal(f.calls.length, 0);
  }
});

test(
  'new connector migration preserves the previous constraint when downgrade encounters an added type',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL },
  async () => {
    const { DataSource } = await import('typeorm');
    const { AdministrativeConnectors1790000018000 } = await import(
      '../../src/platform/database/migrations/1790000018000-administrative-connectors'
    );
    const { connectorTypes } = await import(
      '../../src/modules/applications/connectors/definitions/catalog'
    );
    const source = await new DataSource({
      type: 'postgres',
      url: process.env.TEST_ADMIN_DATABASE_URL,
    }).initialize();
    const runner = source.createQueryRunner();
    await runner.connect();
    try {
      await runner.startTransaction();
      await runner.query('CREATE TEMP TABLE applications (connector_type text)');
      await runner.query(
        'ALTER TABLE applications ADD CONSTRAINT applications_connector_type_check CHECK (true)',
      );
      const migration = new AdministrativeConnectors1790000018000();
      await migration.up(runner);
      for (const type of connectorTypes)
        await runner.query('INSERT INTO applications VALUES ($1)', [type]);
      await runner.query('SAVEPOINT downgrade_check');
      await assert.rejects(() => migration.down(runner));
      await runner.query('ROLLBACK TO SAVEPOINT downgrade_check');
      const count = await runner.query('SELECT count(*)::integer AS count FROM applications');
      assert.equal(count[0].count, 53);
      await runner.query('DELETE FROM applications WHERE connector_type = ANY($1::text[])', [
        types,
      ]);
      await migration.down(runner);
      await runner.query('SAVEPOINT downgraded_check');
      await assert.rejects(() => runner.query("INSERT INTO applications VALUES ('lucid')"));
      await runner.query('ROLLBACK TO SAVEPOINT downgraded_check');
      await runner.query("INSERT INTO applications VALUES ('csv')");
      await runner.rollbackTransaction();
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
      await source.destroy();
    }
  },
);

test('Elasticsearch refuses membership writes when existing enabled-state evidence is missing', async () => {
  const f = fixture('elasticsearch');
  let marked = false;
  const c = createConnector('elasticsearch', f.config, {
    ...context,
    transport: async () =>
      json({ [user.email]: { username: user.email, roles: ['unrelated'], metadata: {} } }),
  });
  await assert.rejects(
    () =>
      c.provision({
        action: 'assign',
        externalId: user.email,
        entitlementId: 'Engineers',
        attributes: {},
        beforeSend: async () => {
          marked = true;
        },
      }),
    /omitted account state/,
  );
  assert.equal(marked, false);
});
