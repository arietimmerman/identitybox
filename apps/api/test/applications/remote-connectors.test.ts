import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { validateConfig } from '../../src/modules/applications/connectors/connectors.registry';
import {
  scimProvision,
  scimSnapshot,
} from '../../src/modules/applications/connectors/definitions/scim/protocol';
import {
  connectorScripts,
  validateSnapshot,
  webOperation,
  webSnapshot,
} from '../../src/modules/applications/connectors/definitions/webservices/operations';
import {
  remoteUrl,
  ScimConfig,
  WebServicesConfig,
} from '../../src/modules/applications/connectors/remote-config';
import { remoteRequest } from '../../src/modules/applications/connectors/remote-http';
import { collectBatches } from '../support/collect-inventory';
const scim: ScimConfig = {
  baseUrl: 'https://example.com/scim/v2',
  auth: 'bearer',
  usersPath: 'Users',
  groupsPath: 'Groups',
  aggregateGroups: true,
  pageSize: 1,
};
const web: WebServicesConfig = {
  baseUrl: 'https://example.com/api',
  auth: 'none',
  operations: {
    aggregate: { enabled: true, method: 'GET', path: 'users' },
    create: { enabled: true, method: 'POST', path: 'users' },
    update: { enabled: true, method: 'PATCH', path: 'users/{externalId}' },
  },
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const noScript = async () => {
  throw new Error('Unexpected script execution');
};
test('remote configuration validates scripts, authentication and destination boundaries', () => {
  validateConfig('scim', scim);
  validateConfig('webservices', web);
  validateConfig('webservices', {
    ...web,
    operations: {
      create: {
        ...web.operations.create,
        requestScript: 'function transform(c) { return c.request; }',
      },
    },
  });
  for (const config of [
    { ...scim, pageSize: 0 },
    { ...scim, auth: 'basic' },
    { ...scim, clientSecret: 'unsafe' },
    { ...scim, baseUrl: 'https://127.0.0.1/scim' },
    { ...scim, baseUrl: 'http://example.com/scim' },
  ])
    assert.throws(() => validateConfig('scim', config));
  for (const path of [
    'https://evil.example/users',
    '//evil.example/users',
    '../outside',
    'https://example.com/scim/other',
    'Users\\..\\other',
  ])
    assert.throws(() => remoteUrl(scim.baseUrl, path));
  assert.equal(remoteUrl(scim.baseUrl, '/Users').href, 'https://example.com/scim/v2/Users');
  assert.throws(() =>
    validateConfig('webservices', {
      ...web,
      operations: { create: { enabled: true, method: 'TRACE', path: 'users' } },
    }),
  );
});
test('SCIM aggregates paginated users, groups and direct memberships', async () => {
  const calls: string[] = [];
  const snapshot = await collectBatches(
    scimSnapshot(scim, 'token', async (input, init) => {
      const url = new URL(String(input));
      calls.push(url.href);
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer token');
      assert.equal(init?.redirect, 'error');
      if (url.pathname.endsWith('/Groups'))
        return json({
          totalResults: 1,
          startIndex: 1,
          Resources: [
            {
              id: 'g',
              displayName: 'Readers',
              members: [{ value: '1' }, { value: 'nested-group' }],
            },
          ],
        });
      const start = Number(url.searchParams.get('startIndex'));
      return json({
        totalResults: 2,
        startIndex: start,
        Resources: [{ id: String(start), userName: `user${start}`, active: start === 1 }],
      });
    }),
  );
  assert.equal(calls.length, 3);
  assert.equal(snapshot.accounts[1].status, 'disabled');
  assert.deepEqual(snapshot.memberships, [{ account: '1', authorization: 'g' }]);
});
test('SCIM rejects incomplete, repeated and malformed inventory', async () => {
  for (const body of [
    { totalResults: 1, Resources: [] },
    { totalResults: 1, Resources: [{ id: 'u', active: 'true' }] },
    { totalResults: 2, Resources: [{ id: 'u', userName: 'U' }] },
  ])
    await assert.rejects(collectBatches(scimSnapshot(scim, 'token', async () => json(body))));
  assert.equal(
    (
      await collectBatches(
        scimSnapshot({ ...scim, aggregateGroups: false }, 'token', async () =>
          json({ totalResults: 0, Resources: [] }),
        ),
      )
    ).accounts.length,
    0,
  );
});
test('SCIM provisioning creates, patches, enables, disables, deletes and changes memberships', async () => {
  const calls: { url: string; method?: string; body: any }[] = [];
  const transport: typeof fetch = async (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return init?.method === 'POST' ? json({ id: 'created' }) : new Response(null, { status: 204 });
  };
  for (const action of ['create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'])
    await scimProvision(
      scim,
      'token',
      action,
      action === 'create' ? null : 'user/id',
      { userName: 'alice' },
      'group/id',
      transport,
    );
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body.schemas[0], 'urn:ietf:params:scim:schemas:core:2.0:User');
  assert.equal(calls[1].url, 'https://example.com/scim/v2/Users/user%2Fid');
  assert.equal(calls[2].body.Operations[0].value.active, true);
  assert.equal(calls[3].body.Operations[0].value.active, false);
  assert.equal(calls[4].method, 'DELETE');
  assert.equal(calls[5].body.Operations[0].op, 'add');
  assert.equal(calls[6].body.Operations[0].path, 'members[value eq "user/id"]');
  await assert.rejects(scimProvision(scim, 'token', 'create', null, {}, undefined, transport));
  await assert.rejects(scimProvision(scim, 'token', 'delete', '..', {}, undefined, transport));
  await scimProvision(scim, 'token', 'delete', 'gone', {}, undefined, async () => json({}, 404));
  await assert.rejects(
    scimProvision(scim, 'token', 'update', 'u', { userName: 'x' }, undefined, async () =>
      json({}, 403),
    ),
  );
});
test('HTTP requests bound payloads, reserve credentials and support raw bodies', async () => {
  await remoteRequest(
    { ...scim, auth: 'basic', username: 'admin' },
    'password',
    {
      path: 'Users',
      method: 'POST',
      body: 'name=Alice',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    },
    async (_input, init) => {
      assert.equal(init?.body, 'name=Alice');
      assert.equal(
        new Headers(init?.headers).get('authorization'),
        'Basic ' + Buffer.from('admin:password').toString('base64'),
      );
      return new Response(null, { status: 204 });
    },
  );
  for (const headers of [
    { Authorization: 'stolen' },
    { Host: 'evil' },
    { 'X-Test': 'a\nb' },
  ] as Record<string, string>[])
    await assert.rejects(remoteRequest(scim, 'secret', { path: 'Users', method: 'GET', headers }));
  await assert.rejects(
    remoteRequest(scim, 'secret', {
      path: 'Users',
      method: 'POST',
      body: 'x'.repeat(256 * 1024 + 1),
    }),
  );
  await assert.rejects(
    remoteRequest(
      scim,
      'secret',
      { path: 'Users', method: 'GET' },
      async () => new Response('x'.repeat(1024 * 1024 + 1)),
    ),
    /response limit/,
  );
});
test('web handlers construct requests and normalize responses; failures stay failures', async () => {
  const config: WebServicesConfig = {
    ...web,
    operations: {
      create: { ...web.operations.create!, requestScript: 'request', responseScript: 'response' },
    },
  };
  const result = await webOperation(
    config,
    '',
    'create',
    { attributes: { name: 'Alice' }, operationId: 'op' },
    async (code, context) => {
      assert.equal(context.operationId, 'op');
      assert.ok(!('secret' in context));
      return code === 'request'
        ? {
            path: 'users',
            method: 'POST',
            headers: { 'Idempotency-Key': 'op' },
            body: { profile: context.attributes },
          }
        : { id: (context.response as any).body.key };
    },
    async (_input, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), { profile: { name: 'Alice' } });
      return json({ key: 'remote-id' }, 201);
    },
  );
  assert.deepEqual(result, { id: 'remote-id' });
  await assert.rejects(webOperation(web, '', 'disable', {}, noScript), /enable/);
  await assert.rejects(
    webOperation(
      config,
      '',
      'create',
      {},
      async (code) => (code === 'request' ? { path: 'users', method: 'POST' } : { id: 'fake' }),
      async () => json({}, 500),
    ),
    /HTTP 500/,
  );
  await assert.rejects(
    webOperation(config, '', 'create', {}, async () => ({
      path: 'https://evil.example/',
      method: 'POST',
    })),
    /configured base/,
  );
});
test('web aggregation combines pages and validates references and pagination', async () => {
  const account = { externalId: 'u', username: 'alice', status: 'active', attributes: {} };
  const snapshot = await collectBatches(
    webSnapshot(web, '', noScript, async (input) =>
      String(input).includes('page=2')
        ? json({
            accounts: [],
            authorizations: [{ externalId: 'g', name: 'G', kind: 'group', attributes: {} }],
            memberships: [{ account: 'u', authorization: 'g' }],
          })
        : json({ accounts: [account], authorizations: [], memberships: [], next: 'users?page=2' }),
    ),
  );
  assert.equal(snapshot.memberships.length, 1);
  assert.throws(() => validateSnapshot({ ...snapshot, accounts: [account, account] }));
  assert.throws(() => validateSnapshot({ ...snapshot, accounts: [] }));
  await assert.rejects(
    collectBatches(
      webSnapshot(web, '', noScript, async () =>
        json({ accounts: [], authorizations: [], memberships: [], next: 'users?page=2' }),
      ),
    ),
    /repeated/,
  );
});
test('connector scripts require the isolated runner with no in-process fallback', async () => {
  const old = process.env.TRANSFORM_RUNNER_URL;
  delete process.env.TRANSFORM_RUNNER_URL;
  try {
    await assert.rejects(
      connectorScripts('tenant', 'test')('function transform(c) { return c; }', {}),
      /isolated transform runner/,
    );
  } finally {
    if (old !== undefined) process.env.TRANSFORM_RUNNER_URL = old;
  }
});

test('create attempt is recorded only after validation and immediately before transport', async () => {
  let marked = false,
    sent = false;
  const before = async () => {
    marked = true;
  };
  const transport: typeof fetch = async () => {
    assert.equal(marked, true);
    sent = true;
    return json({ id: 'created' });
  };
  await assert.rejects(
    scimProvision(scim, 'token', 'create', null, {}, undefined, transport, before),
  );
  assert.equal(marked, false);
  assert.equal(sent, false);
  await scimProvision(
    scim,
    'token',
    'create',
    null,
    { userName: 'alice' },
    undefined,
    transport,
    before,
  );
  assert.equal(sent, true);
  marked = false;
  sent = false;
  const config: WebServicesConfig = {
    ...web,
    operations: { create: { ...web.operations.create!, requestScript: 'request' } },
  };
  await assert.rejects(
    webOperation(
      config,
      '',
      'create',
      {},
      async () => {
        throw new Error('Invalid script');
      },
      transport,
      undefined,
      before,
    ),
  );
  assert.equal(marked, false);
  assert.equal(sent, false);
});
