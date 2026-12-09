import { createConnector } from '../support/production-connector';
import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import type {
  ConnectorContext,
  ProvisionCommand,
} from '../../src/modules/applications/connectors/basic.connector';
import {
  settingsDefaults,
  type SettingsConnectorType,
} from '../../src/modules/applications/connectors/definitions/catalog';
import type { SettingsConfig } from '../../src/modules/applications/connectors/definitions/types';
import { collectInventory } from '../support/collect-inventory';

const context: ConnectorContext = {
  tenant: 'tenant-a',
  actor: 'admin-a',
  secret: 'provider-secret',
};
const configuration = (type: SettingsConnectorType): SettingsConfig => {
  const cfg = settingsDefaults(type);
  Object.assign(cfg.settings, {
    ...(type === 'figma' ? { tenantId: 'tenant-1' } : {}),
    ...(type === 'github-enterprise' ? { enterprise: 'example' } : {}),
    ...(type === 'gitlab' ? { baseUrl: 'https://gitlab.example.test' } : {}),
    ...(type === 'zoom' ? { accountId: 'account-1', clientId: 'client-1' } : {}),
    ...(type === 'okta' ? { baseUrl: 'https://example.okta.com', clientId: 'client-1' } : {}),
    ...(type === 'google-workspace'
      ? { customerId: 'C123456', delegatedAdmin: 'admin@example.test' }
      : {}),
  });
  return cfg;
};
const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  Response.json(body, { status, headers });
const empty = (status = 204) => new Response(null, { status });
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKey = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const serviceKey = JSON.stringify({
  type: 'service_account',
  client_email: 'reader@example.iam.gserviceaccount.com',
  private_key: privateKey,
  private_key_id: 'key-1',
  token_uri: 'https://evil.example.test/token',
});
const scimTypes = ['notion', 'figma', 'asana', 'miro', 'datadog', 'github-enterprise'] as const;

for (const type of scimTypes) {
  test(`${type}: complete paged aggregation, schema sampling, lookup, all supported writes and membership read-back`, async () => {
    const members = new Set(['u1']);
    const reads: string[] = [],
      writes: { url: URL; body: any; method: string }[] = [];
    let marked = false;
    const users = [
      { id: 'u1', userName: 'alice@example.test', active: true },
      { id: 'u2', userName: 'bob@example.test', active: false },
    ];
    const transport: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      assert.equal(init?.redirect, 'error');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer provider-secret');
      if (type === 'github-enterprise')
        assert.equal(new Headers(init?.headers).get('x-github-api-version'), '2026-03-10');
      if (method !== 'GET') {
        assert.equal(marked, true, 'write marker must run before the external write');
        marked = false;
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        writes.push({ url, body, method });
        if (url.pathname.endsWith('/Groups/g1')) {
          const operation = body.Operations[0];
          if (operation.op === 'add') members.add('u2');
          else members.delete('u2');
        }
        if (method === 'POST') return json({ id: 'created', userName: body.userName }, 201);
        return empty();
      }
      reads.push(url.href);
      const group = (id: string) => ({
        id,
        displayName: id === 'g1' ? 'Developers' : 'Operators',
        members: id === 'g1' ? [...members].map((value) => ({ value })) : [],
      });
      if (/\/Groups\/g[12]$/.test(url.pathname))
        return json(group(url.pathname.split('/').at(-1)!));
      const accountCollection = url.pathname.endsWith('/Users');
      let list: any[] = accountCollection ? users : [group('g1'), group('g2')];
      if (url.searchParams.has('filter'))
        list = list.filter((row) => row.userName === 'alice@example.test');
      const index = url.searchParams.has('cursor')
        ? 1
        : Number(url.searchParams.get('startIndex') ?? '1') - 1;
      let page = list.slice(index, index + 1);
      if (!accountCollection && type !== 'figma')
        page = page.map((row) => ({ ...row, members: [] })); // summaries cannot be membership evidence
      return json({
        Resources: page,
        totalResults: list.length,
        startIndex: index + 1,
        itemsPerPage: page.length,
        ...(type === 'asana' && index + page.length < list.length ? { nextCursor: 'page-2' } : {}),
      });
    };
    const connector = createConnector(type, configuration(type), { ...context, transport });
    const sample = await connector.sampleAccounts();
    assert.equal(sample.length, 1);
    assert.ok(!reads.some((url) => url.includes('/Groups')));
    reads.length = 0;
    const snapshot = await collectInventory(connector);
    assert.deepEqual(
      snapshot.accounts.map((row) => row.status),
      ['active', 'disabled'],
    );
    assert.equal(snapshot.authorizations.length, 2);
    assert.deepEqual(snapshot.memberships, [{ account: 'u1', authorization: 'g1' }]);
    assert.ok(
      reads.some((url) =>
        type === 'asana' ? url.includes('cursor=page-2') : url.includes('startIndex=2'),
      ),
    );
    assert.equal(await connector.findAccount('alice@example.test'), 'u1');
    for (const action of [
      'create',
      'update',
      'disable',
      'enable',
      'assign',
      'unassign',
      'delete',
    ] as const) {
      const attributes =
        action === 'create'
          ? { userName: 'new@example.test', name: { formatted: 'New Person' } }
          : action === 'update'
            ? { title: 'Engineer' }
            : {};
      const command: ProvisionCommand = {
        action,
        externalId: action === 'create' ? null : 'u2',
        entitlementId: 'g1',
        attributes,
        beforeSend: async () => {
          marked = true;
        },
      };
      if (type === 'asana' && action === 'enable') {
        const count = writes.length;
        await assert.rejects(connector.provision(command), /does not support/);
        assert.equal(writes.length, count);
        continue;
      }
      const result = await connector.provision(command);
      if (action === 'create') assert.equal(result?.id, 'created');
      if (action === 'assign') assert.equal(await connector.readMembership('u2', 'g1'), true);
      if (action === 'unassign') assert.equal(await connector.readMembership('u2', 'g1'), false);
    }
    const disable = writes.find(
      (row) =>
        row.method === 'PATCH' &&
        row.url.pathname.endsWith('/Users/u2') &&
        row.body.Operations[0].path === 'active',
    );
    assert.equal(disable?.body.Operations[0].value, false);
    const remove = writes.find((row) => row.body?.Operations?.[0].op === 'remove')!.body
      .Operations[0];
    assert.equal(
      remove.path,
      ['miro', 'github-enterprise'].includes(type) ? 'members' : 'members[value eq "u2"]',
    );
    await assert.rejects(
      connector.provision({
        action: 'create',
        accountType: 'service',
        externalId: null,
        attributes: { userName: 'x' },
      }),
      /does not support/,
    );
    assert.ok(!JSON.stringify(snapshot).includes(context.secret));
  });
}

function nativeService(type: 'zoom' | 'okta' | 'google-workspace' | 'gitlab') {
  const numeric = type === 'gitlab';
  const userId = numeric ? '1' : 'u1',
    secondId = numeric ? '2' : 'u2',
    groupId = numeric ? '10' : 'g1';
  const members = new Set([userId]);
  const requests: { url: URL; method: string; body: any; headers: Headers }[] = [];
  let marked = false,
    markerCount = 0;
  const users = new Map<string, Record<string, any>>();
  const user = (id: string, login: string, active: boolean) =>
    type === 'zoom'
      ? { id, email: login, status: active ? 'active' : 'inactive' }
      : type === 'google-workspace'
        ? {
            id,
            primaryEmail: login,
            name: { givenName: 'Alice', familyName: 'Example' },
            suspended: !active,
            customerId: 'C123456',
          }
        : type === 'okta'
          ? {
              id,
              profile: { login, email: login, firstName: 'Alice', lastName: 'Example' },
              status: active ? 'ACTIVE' : 'SUSPENDED',
              credentials: { secret: 'must-not-import' },
            }
          : {
              id: Number(id),
              username: login.split('@')[0],
              email: login,
              name: 'Alice Example',
              state: active ? 'active' : 'blocked',
            };
  users.set(userId, user(userId, 'alice@example.test', true));
  users.set(secondId, user(secondId, 'bob@example.test', false));
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input)),
      method = init?.method ?? 'GET',
      headers = new Headers(init?.headers);
    const body = init?.body
      ? headers.get('content-type') === 'application/x-www-form-urlencoded'
        ? new URLSearchParams(String(init.body))
        : JSON.parse(String(init.body))
      : undefined;
    requests.push({ url, method, headers, body });
    assert.equal(init?.redirect, 'error');
    if (url.pathname.endsWith('/token')) {
      if (type === 'zoom') {
        assert.equal(url.href, 'https://zoom.us/oauth/token');
        assert.equal(body.get('grant_type'), 'account_credentials');
        assert.equal(body.get('account_id'), 'account-1');
        assert.equal(
          headers.get('authorization'),
          `Basic ${Buffer.from('client-1:provider-secret').toString('base64')}`,
        );
      } else {
        assert.equal(url.href, 'https://oauth2.googleapis.com/token');
        const jwt = body.get('assertion');
        const [header, payload, signature] = jwt.split('.');
        const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
        assert.equal(claims.aud, url.href);
        assert.equal(claims.sub, 'admin@example.test');
        assert.ok(claims.scope.includes('admin.directory.group.member'));
        assert.ok(
          verify(
            'RSA-SHA256',
            Buffer.from(`${header}.${payload}`),
            createPublicKey(privateKey),
            Buffer.from(signature, 'base64url'),
          ),
        );
        assert.ok(!payload.includes('private_key'));
      }
      return json({ access_token: 'scoped-token', expires_in: 3600 });
    }
    if (type === 'zoom' || type === 'google-workspace')
      assert.equal(headers.get('authorization'), 'Bearer scoped-token');
    else if (type === 'okta') assert.equal(headers.get('authorization'), 'SSWS provider-secret');
    else assert.equal(headers.get('private-token'), 'provider-secret');
    const prefix =
      type === 'zoom'
        ? '/v2/'
        : type === 'okta'
          ? '/api/v1/'
          : type === 'google-workspace'
            ? '/admin/directory/v1/'
            : '/api/v4/';
    assert.ok(url.pathname.startsWith(prefix));
    const path = decodeURIComponent(url.pathname.slice(prefix.length));
    if (type === 'gitlab' && path === 'user') return json({ id: 99, is_admin: true });
    const group =
      type === 'okta'
        ? { id: groupId, profile: { name: 'Developers' }, type: 'OKTA_GROUP' }
        : type === 'gitlab'
          ? { id: Number(groupId), name: 'Developers', full_path: 'engineering' }
          : { id: groupId, name: 'Developers' };
    const memberPath = `groups/${groupId}/${type === 'okta' ? 'users' : 'members'}`;
    if (method === 'GET') {
      if (path === 'users') {
        let records = [...users.values()];
        if (type === 'zoom')
          records = records.filter((row) => row.status === url.searchParams.get('status'));
        if (type === 'okta' && url.searchParams.has('filter'))
          records = records.filter((row) => row.status === 'DEPROVISIONED');
        if (type === 'okta' && !url.searchParams.has('filter'))
          records = records.filter((row) => row.status !== 'DEPROVISIONED');
        if (type === 'gitlab' && url.searchParams.has('username'))
          records = records.filter((row) => row.username === url.searchParams.get('username'));
        return type === 'gitlab' || type === 'okta'
          ? json(records, 200, { 'X-Next-Page': '' })
          : json({
              kind: 'admin#directory#users',
              users: records,
              ...(type === 'zoom' ? { total_records: records.length, next_page_token: '' } : {}),
            });
      }
      if (path.startsWith('users/')) {
        const id = path.slice(6);
        const found =
          users.get(id) ??
          [...users.values()].find(
            (row) => row.email === id || row.primaryEmail === id || row.profile?.login === id,
          );
        return found ? json(found) : empty(404);
      }
      if (path === 'groups')
        return type === 'okta' || type === 'gitlab'
          ? json([group])
          : json({
              kind: 'admin#directory#groups',
              groups: [group],
              ...(type === 'zoom' ? { total_records: 1 } : {}),
            });
      if (path === `groups/${groupId}`) return json(group);
      if (path === memberPath) {
        const records = [...members].map((id) => ({
          ...users.get(id),
          ...(type === 'google-workspace'
            ? { type: 'USER', role: 'MEMBER' }
            : type === 'gitlab'
              ? { access_level: 30 }
              : {}),
        }));
        return type === 'gitlab' || type === 'okta'
          ? json(records)
          : json({
              members: records,
              kind: 'admin#directory#members',
              ...(type === 'zoom' ? { total_records: records.length } : {}),
            });
      }
      if (path.startsWith(`${memberPath}/`)) {
        const id = path.slice(memberPath.length + 1);
        return members.has(id)
          ? json({ id, type: 'USER', role: 'MEMBER', access_level: 30 })
          : empty(404);
      }
      throw new Error(`Unexpected read ${path}`);
    }
    assert.equal(marked, true, `Missing write marker for ${method} ${path}`);
    marked = false;
    if (path === memberPath || path.startsWith(`${memberPath}/`)) {
      const id =
        path === memberPath
          ? type === 'zoom'
            ? body.members[0].id
            : type === 'google-workspace'
              ? body.id
              : String(body.user_id)
          : path.slice(memberPath.length + 1);
      if (method === 'DELETE') members.delete(id);
      else members.add(id);
      return empty();
    }
    if (path === 'users' && method === 'POST') {
      const id = numeric ? '3' : 'created';
      const created = user(id, 'new@example.test', true);
      users.set(id, created);
      return json(created, 201);
    }
    const id = path.split('/')[1];
    if (method === 'DELETE') {
      users.delete(id);
      return empty();
    }
    const current = users.get(id)!;
    if (type === 'zoom') {
      if (path.endsWith('/status'))
        current.status = body.action === 'activate' ? 'active' : 'inactive';
      else Object.assign(current, body);
    } else if (type === 'google-workspace') Object.assign(current, body);
    else if (type === 'gitlab') {
      if (path.endsWith('/block')) current.state = 'blocked';
      else if (/\/(unblock|activate|unban)$/.test(path)) current.state = 'active';
      else Object.assign(current, body);
    } else {
      if (path.includes('/lifecycle/'))
        current.status = path.endsWith('/suspend')
          ? 'SUSPENDED'
          : path.endsWith('/deactivate')
            ? 'DEPROVISIONED'
            : 'ACTIVE';
      else Object.assign(current, body);
    }
    return type === 'okta' || type === 'gitlab' ? json(current) : empty();
  };
  const marker = async () => {
    marked = true;
    markerCount++;
  };
  return {
    transport,
    requests,
    users,
    members,
    marker,
    userId,
    secondId,
    groupId,
    get markerCount() {
      return markerCount;
    },
  };
}

for (const type of ['zoom', 'okta', 'google-workspace', 'gitlab'] as const) {
  test(`${type}: aggregation and every lifecycle/access action use the native API and write markers`, async () => {
    const service = nativeService(type);
    const cfg = configuration(type);
    const connector = createConnector(type, cfg, {
      ...context,
      secret: type === 'google-workspace' ? serviceKey : context.secret,
      transport: service.transport,
    });
    const snapshot = await collectInventory(connector);
    assert.equal(snapshot.accounts.length, 2);
    assert.equal(snapshot.authorizations.length, 1);
    assert.equal(snapshot.memberships.length, 1);
    assert.deepEqual(
      snapshot.accounts.map((row) => row.status),
      ['active', 'disabled'],
    );
    assert.ok(!JSON.stringify(snapshot).includes('must-not-import'));
    assert.equal(
      await connector.findAccount(type === 'gitlab' ? 'alice' : 'alice@example.test'),
      service.userId,
    );
    const createAttributes =
      type === 'google-workspace'
        ? {
            primaryEmail: 'new@example.test',
            name: { givenName: 'New', familyName: 'Person' },
            password: 'new-user-password-123!',
          }
        : type === 'zoom'
          ? { email: 'new@example.test', type: 1 }
          : type === 'okta'
            ? {
                login: 'new@example.test',
                profile: { email: 'new@example.test', firstName: 'New', lastName: 'Person' },
              }
            : { username: 'new', email: 'new@example.test', name: 'New Person' };
    const created = await connector.provision({
      action: 'create',
      externalId: null,
      attributes: createAttributes,
      beforeSend: service.marker,
    });
    assert.equal(created?.id, type === 'gitlab' ? '3' : 'created');
    const update =
      type === 'google-workspace'
        ? { name: { givenName: 'Updated', familyName: 'Person' } }
        : type === 'zoom'
          ? { first_name: 'Updated' }
          : type === 'okta'
            ? { profile: { firstName: 'Updated' } }
            : { name: 'Updated Person' };
    await connector.provision({
      action: 'update',
      externalId: service.userId,
      attributes: update,
      beforeSend: service.marker,
    });
    for (const action of ['disable', 'enable', 'assign', 'unassign'] as const) {
      await connector.provision({
        action,
        externalId:
          action === 'assign' || action === 'unassign' ? service.secondId : service.userId,
        entitlementId: service.groupId,
        attributes: {},
        beforeSend: service.marker,
      });
      if (action === 'assign' || action === 'unassign')
        assert.equal(
          await connector.readMembership(service.secondId, service.groupId),
          action === 'assign',
        );
    }
    await connector.provision({
      action: 'delete',
      externalId: service.userId,
      attributes: {},
      beforeSend: service.marker,
    });
    assert.ok(service.markerCount >= 7);
    assert.equal(service.users.has(service.userId), false);
    await assert.rejects(
      connector.provision({
        action: 'update',
        externalId: service.secondId,
        attributes: { arbitraryDangerousField: true },
        beforeSend: service.marker,
      }),
      /Unsupported account attribute/,
    );
  });
}

for (const type of ['zoom', 'okta', 'google-workspace', 'gitlab'] as const) {
  test(`${type}: every page and direct group member is aggregated using provider pagination`, async () => {
    const service = nativeService(type);
    service.members.add(service.secondId);
    if (type === 'zoom')
      service.users.set('u3', { id: 'u3', email: 'third@example.test', status: 'active' });
    const transport: typeof fetch = async (input, init) => {
      const response = await service.transport(input, init);
      const url = new URL(String(input));
      if (
        init?.method !== 'GET' ||
        response.status !== 200 ||
        url.searchParams.get('maxResults') === '1'
      )
        return response;
      const body: any = await response.json();
      const key = Array.isArray(body)
        ? null
        : Array.isArray(body.users)
          ? 'users'
          : Array.isArray(body.members)
            ? 'members'
            : null;
      const items = Array.isArray(body) ? body : key ? body[key] : null;
      if (!items || items.length < 2) return json(body);
      const next =
        url.searchParams.has('pageToken') ||
        url.searchParams.has('next_page_token') ||
        url.searchParams.has('after') ||
        url.searchParams.get('page') === '2';
      const page = items.slice(next ? 1 : 0, next ? undefined : 1);
      if (type === 'google-workspace')
        return json({ ...body, [key!]: page, ...(!next ? { nextPageToken: 'page-2' } : {}) });
      if (type === 'zoom')
        return json({
          ...body,
          [key!]: page,
          total_records: items.length,
          next_page_token: next ? '' : 'page-2',
        });
      if (type === 'gitlab') return json(page, 200, { 'X-Next-Page': next ? '' : '2' });
      url.searchParams.set('after', 'page-2');
      return json(page, 200, next ? {} : { Link: `<${url.href}>; rel="next"` });
    };
    const connector = createConnector(type, configuration(type), {
      ...context,
      transport,
      secret: type === 'google-workspace' ? serviceKey : context.secret,
    });
    const snapshot = await collectInventory(connector);
    assert.equal(snapshot.accounts.length, type === 'zoom' ? 3 : 2);
    assert.equal(snapshot.memberships.length, 2);
  });
}

test('Okta OAuth signs a scoped assertion, pins its issuer endpoint and uses nested lookup attributes', async () => {
  const cfg = configuration('okta');
  cfg.settings.authMode = 'oauth2';
  let tokens = 0;
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/token')) {
      tokens++;
      assert.equal(url.href, 'https://example.okta.com/oauth2/v1/token');
      const form = new URLSearchParams(String(init?.body));
      assert.equal(form.get('grant_type'), 'client_credentials');
      assert.equal(form.get('scope'), 'okta.users.manage okta.groups.manage');
      const [header, payload, signature] = form.get('client_assertion')!.split('.');
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
      assert.equal(claims.iss, 'client-1');
      assert.equal(claims.sub, 'client-1');
      assert.equal(claims.aud, url.href);
      assert.ok(
        verify(
          'RSA-SHA256',
          Buffer.from(`${header}.${payload}`),
          pair.publicKey,
          Buffer.from(signature, 'base64url'),
        ),
      );
      return json({ access_token: 'oauth-token' });
    }
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer oauth-token');
    return json({ id: 'u1', profile: { login: 'alice@example.test' } });
  };
  const connector = createConnector('okta', cfg, {
    ...context,
    transport,
    secret: JSON.stringify({
      privateKey,
      keyId: 'key-1',
      tokenUrl: 'https://evil.example.test/token',
    }),
  });
  assert.equal(connector.creationLookupAttribute, 'profile/login');
  assert.equal(
    connector.creationLookupValue({ profile: { login: 'alice@example.test' } }),
    'alice@example.test',
  );
  assert.equal(
    connector.creationLookupValue({ 'profile/login': 'literal', profile: { login: 'nested' } }),
    'nested',
  );
  assert.equal(connector.creationLookupValue({ login: 'legacy-alias' }), 'legacy-alias');
  assert.equal(await connector.findAccount('alice@example.test'), 'u1');
  assert.equal(tokens, 1);
});

test('native destination confinement and provider failures prevent writes and preserve create markers', async () => {
  let sends = 0,
    markers = 0;
  const cfg = configuration('okta');
  const connector = createConnector('okta', cfg, {
    ...context,
    transport: async () => {
      sends++;
      return json([], 200, { Link: '<https://evil.example.test/steal>; rel="next"' });
    },
  });
  await assert.rejects(collectInventory(connector), /configured base URL/);
  assert.equal(sends, 1);
  const badToken = createConnector('zoom', configuration('zoom'), {
    ...context,
    transport: async () => json({ error: 'bad credentials' }, 401),
  });
  await assert.rejects(
    badToken.provision({
      action: 'create',
      externalId: null,
      attributes: { email: 'new@example.test', type: 1 },
      beforeSend: async () => {
        markers++;
      },
    }),
    /HTTP 401/,
  );
  assert.equal(markers, 0);
  const admin = createConnector('gitlab', configuration('gitlab'), {
    ...context,
    transport: async () => json({ id: 1, is_admin: false }),
  });
  await assert.rejects(
    admin.provision({
      action: 'delete',
      externalId: '1',
      attributes: {},
      beforeSend: async () => {
        markers++;
      },
    }),
    /instance administrator/,
  );
  assert.equal(markers, 0);
});

test('SCIM invalid pages, missing membership evidence and unavailable reactivation fail closed', async () => {
  const bad = (body: unknown) =>
    createConnector('figma', configuration('figma'), {
      ...context,
      transport: async () => json(body),
    });
  await assert.rejects(collectInventory(bad({ Resources: [] })), /totalResults/);
  await assert.rejects(collectInventory(bad({ Resources: [], totalResults: 1 })), /Incomplete/);
  let called = false;
  await assert.rejects(
    createConnector('asana', configuration('asana'), {
      ...context,
      transport: async () => {
        called = true;
        return empty();
      },
    }).provision({ action: 'enable', externalId: 'u1', attributes: {} }),
    /does not support/,
  );
  assert.equal(called, false);
  const missingMembers = createConnector('figma', configuration('figma'), {
    ...context,
    transport: async (input) =>
      json({
        totalResults: 1,
        Resources: String(input).includes('/Users?')
          ? [{ id: 'u1', userName: 'a' }]
          : [{ id: 'g1', displayName: 'Group without members' }],
      }),
  });
  await assert.rejects(collectInventory(missingMembers), /membership evidence/);
});

test('Asana updates cannot bypass the unsupported reactivation capability', async () => {
  const connector = createConnector('asana', configuration('asana'), {
    ...context,
    transport: async () => {
      throw new Error('No request should be sent');
    },
  });
  await assert.rejects(
    connector.provision({ action: 'update', externalId: 'u1', attributes: { active: true } }),
    /does not support reactivation/,
  );
});

test('successful HTTP status cannot disguise provider error envelopes as provisioning success', async () => {
  const scim = createConnector('notion', configuration('notion'), {
    ...context,
    transport: async () =>
      json({
        schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
        detail: 'a provider diagnostic',
      }),
  });
  await assert.rejects(
    scim.provision({ action: 'disable', externalId: 'u1', attributes: {} }),
    /error response/,
  );
  const zoom = createConnector('zoom', configuration('zoom'), {
    ...context,
    transport: async (input) =>
      String(input).includes('/oauth/token')
        ? json({ access_token: 'token' })
        : json({ code: 200, message: 'Only available for a paid account' }),
  });
  await assert.rejects(
    zoom.provision({ action: 'disable', externalId: 'u1', attributes: {} }),
    /error response/,
  );
});

test('SCIM missing-resource responses remain idempotent even with a standard SCIM Error body', async () => {
  const connector = createConnector('notion', configuration('notion'), {
    ...context,
    transport: async () =>
      json({ schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'], status: '404' }, 404),
  });
  assert.equal(
    await connector.provision({ action: 'delete', externalId: 'missing', attributes: {} }),
    null,
  );
  assert.equal(
    await connector.provision({
      action: 'unassign',
      externalId: 'missing',
      entitlementId: 'g1',
      attributes: {},
    }),
    null,
  );
  assert.equal(await connector.readMembership('missing', 'g1'), false);
});

test('GitLab entitlement verification requires the configured minimum direct access level', async () => {
  const service = nativeService('gitlab');
  const cfg = configuration('gitlab');
  cfg.settings.accessLevel = '40';
  const connector = createConnector('gitlab', cfg, { ...context, transport: service.transport });
  assert.equal(await connector.readMembership(service.userId, service.groupId), false);
});

test('native account field mappings expand schema paths without changing inputs or accepting conflicts', async () => {
  const { expandAccountMappings } = await import(
    '../../src/modules/applications/connectors/definitions/mapped-attributes'
  );
  const input = {
    'profile/login': 'alice@example.test',
    'profile/email': 'alice@example.test',
    'customSchemas/HR/employeeId': '42',
    'literal~1field': 'preserved',
    'emails/0/value': 'alice@example.test',
  };
  assert.deepEqual(expandAccountMappings(input), {
    profile: { login: 'alice@example.test', email: 'alice@example.test' },
    customSchemas: { HR: { employeeId: '42' } },
    'literal/field': 'preserved',
    emails: [{ value: 'alice@example.test' }],
  });
  assert.equal(input['profile/login'], 'alice@example.test');
  assert.throws(
    () => expandAccountMappings({ profile: { login: 'one' }, 'profile/login': 'two' }),
    /Conflicting/,
  );
  assert.throws(() => expandAccountMappings({ '__proto__/polluted': 'bad' }), /Invalid/);
  assert.throws(() => expandAccountMappings({ 'emails/1000000/value': 'bad' }), /array/);
  assert.equal(({} as any).polluted, undefined);
  for (const type of ['google-workspace', 'okta'] as const) {
    const service = nativeService(type);
    const connector = createConnector(type, configuration(type), {
      ...context,
      transport: service.transport,
      secret: type === 'google-workspace' ? serviceKey : context.secret,
    });
    const attributes =
      type === 'google-workspace'
        ? {
            primaryEmail: 'new@example.test',
            'name/givenName': 'New',
            'name/familyName': 'Person',
            password: 'new-user-password-123!',
          }
        : {
            'profile/login': 'new@example.test',
            'profile/email': 'new@example.test',
            'profile/firstName': 'New',
            'profile/lastName': 'Person',
          };
    const result = await connector.provision({
      action: 'create',
      externalId: null,
      attributes,
      beforeSend: service.marker,
    });
    assert.equal(result?.id, 'created');
    const sent = service.requests.find(
      (request) => request.method === 'POST' && request.url.pathname.endsWith('/users'),
    )!.body;
    assert.ok(!Object.keys(sent).some((key) => key.includes('/')));
    assert.equal(type === 'google-workspace' ? sent.name.givenName : sent.profile.firstName, 'New');
  }
});

test('empty native updates are no-ops and invalid authentication is rejected before create markers', async () => {
  let calls = 0,
    markers = 0;
  const transport: typeof fetch = async () => {
    calls++;
    return json({ id: 'unexpected' });
  };
  const emptyUpdate = createConnector('gitlab', configuration('gitlab'), { ...context, transport });
  assert.equal(
    await emptyUpdate.provision({ action: 'update', externalId: '1', attributes: {} }),
    null,
  );
  assert.equal(calls, 0);
  const invalid = createConnector('okta', configuration('okta'), {
    ...context,
    transport,
    secret: 'not-an-ASCII-token-☃',
  });
  await assert.rejects(
    invalid.provision({
      action: 'create',
      externalId: null,
      attributes: {
        profile: {
          login: 'new@example.test',
          email: 'new@example.test',
          firstName: 'New',
          lastName: 'Person',
        },
      },
      beforeSend: async () => {
        markers++;
      },
    }),
    /Invalid application credential/,
  );
  assert.equal(markers, 0);
  assert.equal(calls, 0);
});
