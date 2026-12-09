import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { mapAttributes, validateMappings } from '../../src/modules/applications/connectors/config';
import { MAX_RECORDS } from '../../src/modules/applications/connectors/connector.policy';
import { validateConfig } from '../../src/modules/applications/connectors/connectors.registry';
import {
  csvSnapshot,
  parseCsv,
} from '../../src/modules/applications/connectors/definitions/csv/inventory';
import type { EntraConfig } from '../../src/modules/applications/connectors/definitions/entra/configuration';
import {
  entraSnapshot,
  graphUrl,
} from '../../src/modules/applications/connectors/definitions/entra/protocol';
import { collectBatches } from '../support/collect-inventory';

test('CSV supports BOM, escaped quotes, quoted delimiters and newlines, and rejects ambiguous data', () => {
  assert.deepEqual(parseCsv('\uFEFFid,name,note\r\n1,"A, B","line 1\n""line 2"""\r\n', ','), [
    { id: '1', name: 'A, B', note: 'line 1\n"line 2"' },
  ]);
  assert.deepEqual(parseCsv('id;name\n1;Alice', ';'), [{ id: '1', name: 'Alice' }]);
  for (const text of ['id,id\n1,2', 'id,name\n1', 'id\n"oops', 'id\n"one"junk', 'id\na"b'])
    assert.throws(() => parseCsv(text, ','));
  const snapshot = csvSnapshot(
    'id,name,groups,status,custom\n1,Alice,Readers|Editors|Readers,Y,kept\n2,Bob,Readers,N,extra',
    {
      delimiter: ',',
      idColumn: 'id',
      usernameColumn: 'name',
      groupsColumn: 'groups',
      groupSeparator: '|',
      statusColumn: 'status',
      activeValue: 'Y',
    },
  );
  assert.equal(snapshot.accounts[0].attributes.custom, 'kept');
  assert.equal(snapshot.accounts[1].status, 'disabled');
  assert.equal(snapshot.authorizations.length, 2);
  assert.equal(snapshot.memberships.length, 3);
  assert.throws(() =>
    csvSnapshot('id,name\n1,A\n1,B', { delimiter: ',', idColumn: 'id', usernameColumn: 'name' }),
  );
  assert.throws(() =>
    csvSnapshot('id,name', { delimiter: ',', idColumn: 'id', usernameColumn: 'name' }),
  );
});
test('mapping transforms preserve source data and reject executable or unsafe configuration', () => {
  const source = { profile: { department: ' SALES ' }, age: '42', active: 'false', groups: 'A|B' };
  const rules = [
    {
      target: 'department',
      sourcePath: ['profile', 'department'],
      transforms: [{ op: 'trim' }, { op: 'lowercase' }],
      missing: 'error',
    },
    { target: 'age', sourcePath: ['age'], transforms: [{ op: 'number' }], missing: 'skip' },
    { target: 'active', sourcePath: ['active'], transforms: [{ op: 'boolean' }], missing: 'skip' },
    {
      target: 'groups',
      sourcePath: ['groups'],
      transforms: [{ op: 'split', value: '|' }],
      missing: 'skip',
    },
  ];
  validateMappings(rules);
  assert.deepEqual(mapAttributes(source, rules), {
    department: 'sales',
    age: 42,
    active: false,
    groups: ['A', 'B'],
  });
  assert.equal(source.profile.department, ' SALES ');
  assert.throws(() =>
    validateMappings([{ ...rules[0], transforms: [{ op: 'eval', value: 'process.env' }] }]),
  );
  assert.throws(() => validateMappings([{ ...rules[0], sourcePath: ['__proto__'] }]));
  assert.throws(() => validateMappings([rules[0], rules[0]]));
  assert.throws(() => mapAttributes({ age: 'no' }, [rules[1]]));
  assert.deepEqual(
    mapAttributes({}, [
      {
        target: 'department',
        sourcePath: ['missing'],
        transforms: [{ op: 'default', value: ' Unknown ' }, { op: 'trim' }],
        missing: 'error',
      },
    ]),
    { department: 'Unknown' },
  );
  assert.throws(() =>
    validateConfig('csv', {
      delimiter: ',',
      idColumn: 'id',
      usernameColumn: 'name',
      clientSecret: 'oops',
    }),
  );
});
const config: EntraConfig = {
  directoryId: '11111111-1111-1111-1111-111111111111',
  clientId: '22222222-2222-2222-2222-222222222222',
  userProperties: ['department'],
  groupProperties: [],
};
const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });
test('Entra client credentials, pagination, throttling and direct memberships', async () => {
  const calls: string[] = [];
  let throttled = false;
  const transport: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    assert.equal(init?.redirect, 'error');
    if (url.includes('/token')) {
      assert.ok(String(init?.body).includes('grant_type=client_credentials'));
      return json({ access_token: 'test-token' });
    }
    assert.equal((init?.headers as any).Authorization, 'Bearer test-token');
    if (url.includes('page=2'))
      return json({
        value: [{ id: 'u2', userPrincipalName: 'b@example.test', accountEnabled: false }],
      });
    if (url.includes('/users?')) {
      if (!throttled) {
        throttled = true;
        return json({}, 429, { 'Retry-After': '0' });
      }
      return json({
        value: [
          { id: 'u1', userPrincipalName: 'a@example.test', accountEnabled: true, department: 'IT' },
        ],
        '@odata.nextLink': 'https://graph.microsoft.com/v1.0/users?page=2',
      });
    }
    if (url.includes('/members')) return json({ value: [{ id: 'u1' }, { id: 'nested-group' }] });
    return json({ value: [{ id: 'g1', displayName: 'Readers' }] });
  };
  const snapshot = await collectBatches(entraSnapshot(config, 'secret', transport));
  assert.equal(snapshot.accounts.length, 2);
  assert.equal(snapshot.accounts[0].attributes.department, 'IT');
  assert.equal(snapshot.accounts[1].status, 'disabled');
  assert.deepEqual(snapshot.memberships, [{ account: 'u1', authorization: 'g1' }]);
  assert.ok(calls.some((url) => url.includes('department')));
});
test('Entra rejects foreign pagination URLs and incomplete Graph responses', async () => {
  assert.throws(() => graphUrl('https://attacker.test/v1.0/users'));
  assert.throws(() => graphUrl('http://graph.microsoft.com/v1.0/users'));
  assert.throws(() => graphUrl('https://graph.microsoft.com/beta/users'));
  let calls = 0;
  await assert.rejects(
    collectBatches(
      entraSnapshot(config, 'secret', async () =>
        ++calls === 1
          ? json({ access_token: 'token' })
          : json({ value: [{ id: 'u1' }], '@odata.nextLink': 'https://attacker.test/v1.0/users' }),
      ),
    ),
  );
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(
    collectBatches(
      entraSnapshot(config, 'secret', async () =>
        ++calls === 1 ? json({ access_token: 'token' }) : json({ error: 'denied' }, 403),
      ),
    ),
  );
});
test('CSV enforces byte, account and column limits', () => {
  const limit = 5 * 1024 * 1024;
  assert.equal(parseCsv('id\n' + 'x'.repeat(limit - 3), ',')[0].id.length, limit - 3);
  assert.throws(() => parseCsv('id\n' + 'x'.repeat(limit - 2), ','), /5 MiB/);
  assert.throws(() => parseCsv('id\n' + 'é'.repeat(limit / 2), ','), /5 MiB/);
  assert.equal(parseCsv('id\n' + '1\n'.repeat(MAX_RECORDS), ',').length, MAX_RECORDS);
  assert.throws(() => parseCsv('id\n' + '1\n'.repeat(MAX_RECORDS + 1), ','), /too many records/);
  assert.throws(
    () => parseCsv(Array.from({ length: 501 }, (_, i) => `field${i}`).join(','), ','),
    /500/,
  );
  for (const text of ['id\n\u0000', 'id\n\ufffd'])
    assert.throws(() => parseCsv(text, ','), /UTF-8/);
});
test('mappings support literal source keys, missing policies and ordered transforms', () => {
  const rule = {
    target: 'department',
    sourcePath: ['profile/department~name'],
    transforms: [],
    missing: 'skip',
  };
  const mappings = [rule];
  validateMappings(mappings);
  assert.deepEqual(mapAttributes({ 'profile/department~name': 'Sales' }, mappings), {
    department: 'Sales',
  });
  assert.deepEqual(mapAttributes({}, mappings), {});
  assert.deepEqual(mapAttributes({}, [{ ...mappings[0], missing: 'clear' }]), { department: null });
  assert.throws(() => mapAttributes({}, [{ ...mappings[0], missing: 'error' }]), /missing/);
  assert.deepEqual(
    mapAttributes({ tags: ['A', 'B'] }, [
      {
        target: 'tags',
        sourcePath: ['tags'],
        missing: 'error',
        transforms: [{ op: 'join', value: ',' }, { op: 'lowercase' }],
      },
    ]),
    { tags: 'a,b' },
  );
});
test('Entra follows group and member pages and keeps nested source attributes', async () => {
  const transport: typeof fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/token')) return json({ access_token: 'token' });
    if (url.pathname.endsWith('/users'))
      return json({ value: [{ id: 'u1', profile: { department: 'IT' } }] });
    if (url.pathname.endsWith('/groups'))
      return url.searchParams.has('page')
        ? json({ value: [{ id: 'g2', displayName: 'Empty group' }] })
        : json({
            value: [{ id: 'g1', displayName: 'Readers' }],
            '@odata.nextLink': 'https://graph.microsoft.com/v1.0/groups?page=2',
          });
    if (url.pathname.includes('/g2/')) return json({ value: [] });
    return url.searchParams.has('page')
      ? json({ value: [{ id: 'u1' }] })
      : json({
          value: [{ id: 'nested-group' }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/groups/g1/members?page=2',
        });
  };
  const snapshot = await collectBatches(entraSnapshot(config, 'secret', transport));
  assert.deepEqual(snapshot.accounts[0].attributes.profile, { department: 'IT' });
  assert.equal(snapshot.authorizations.length, 2);
  assert.deepEqual(snapshot.memberships, [{ account: 'u1', authorization: 'g1' }]);
});
test('Entra refuses malformed tokens, partial pages, collection changes and invalid properties', async () => {
  for (const token of [null, [], {}, { access_token: 42 }]) {
    await assert.rejects(
      collectBatches(entraSnapshot(config, 'secret', async () => json(token))),
      /access token/,
    );
  }
  for (const link of [
    null,
    '',
    ' ',
    false,
    '/v1.0/users?page=2',
    'https://graph.microsoft.com/v1.0/groups',
  ]) {
    let calls = 0;
    await assert.rejects(
      collectBatches(
        entraSnapshot(config, 'secret', async () =>
          ++calls === 1
            ? json({ access_token: 'token' })
            : json({ value: [{ id: 'u1' }], '@odata.nextLink': link }),
        ),
      ),
      /pagination/i,
    );
    assert.equal(calls, 2);
  }
  for (const user of [
    { id: 'u1', accountEnabled: 'false' },
    { id: 'u1', userPrincipalName: { invalid: true } },
  ]) {
    await assert.rejects(
      collectBatches(
        entraSnapshot(config, 'secret', async (input) =>
          String(input).endsWith('/token')
            ? json({ access_token: 'token' })
            : json({ value: String(input).includes('/users?') ? [user] : [] }),
        ),
      ),
      /Invalid Graph/,
    );
  }
  let attempts = 0;
  await assert.rejects(
    collectBatches(
      entraSnapshot(config, 'secret', async () => {
        attempts++;
        return json({}, 429, { 'Retry-After': '0' });
      }),
    ),
    /HTTP 429/,
  );
  assert.equal(attempts, 4);
  await assert.rejects(
    collectBatches(
      entraSnapshot(config, 'secret', async (input) =>
        String(input).endsWith('/token')
          ? json({ access_token: 'token' })
          : json({ value: [], '@odata.nextLink': String(input) }),
      ),
    ),
    /Repeated/,
  );
});

test('multiple source fields use ordered fallback without overwriting resolved values', () => {
  const first = {
    target: 'department',
    sourcePath: ['primary'],
    transforms: [],
    missing: 'skip',
  } as const;
  const rules = [
    { ...first, sourcePath: ['primary'], transforms: [] },
    { ...first, sourcePath: ['secondary'], transforms: [] },
  ];
  validateMappings(rules);
  assert.deepEqual(mapAttributes({ primary: 'Finance', secondary: 'Sales' }, rules), {
    department: 'Finance',
  });
  assert.deepEqual(mapAttributes({ secondary: 'Sales' }, rules), { department: 'Sales' });
  assert.deepEqual(mapAttributes({}, rules), {});
  assert.deepEqual(mapAttributes({ primary: false, secondary: true }, rules), {
    department: false,
  });
  assert.deepEqual(mapAttributes({ primary: 0, secondary: 12 }, rules), { department: 0 });
  assert.deepEqual(
    mapAttributes({ secondary: 'Sales' }, [{ ...rules[0], missing: 'clear' }, rules[1]]),
    { department: null },
  );
  assert.throws(
    () => mapAttributes({ secondary: 'Sales' }, [{ ...rules[0], missing: 'error' }, rules[1]]),
    /missing/,
  );
  assert.throws(() => validateMappings([rules[0], rules[0]]), /unique/);
});
