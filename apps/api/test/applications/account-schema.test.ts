import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  inferAccountSchema,
  validateAccountSchema,
} from '../../src/modules/applications/account-schema';
import {
  accountAttributeOptions,
  schemaPath,
  parseSchemaPath,
} from '../../src/contracts/account-schema';
import { ScimConnector } from '../../src/modules/applications/connectors/definitions/scim/connector';
import { WebServicesConnector } from '../../src/modules/applications/connectors/definitions/webservices/connector';
import { EntraConnector } from '../../src/modules/applications/connectors/definitions/entra/connector';
import { Applications } from '../../src/modules/applications/applications.service';
import { Application } from '../../src/modules/applications/application.entity';

const account = (attributes: Record<string, unknown>, accountType = 'user') => ({
  externalId: '1',
  username: 'a',
  status: 'active' as const,
  accountType,
  attributes,
});
const json = (body: unknown) => new Response(JSON.stringify(body));

test('schema infers nested paths, arrays and nulls per type without retaining values', () => {
  const schema = inferAccountSchema([
    account({
      profile: { email: 'private@example.com' },
      groups: ['secret-group'],
      missing: null,
      mixed: 1,
      'a/b~': true,
    }),
    account({ mixed: 'text', missing: false }),
    account({ mixed: 2 }),
    account({ appId: 'secret-app' }, 'service'),
  ]);
  validateAccountSchema(schema);
  const fields = accountAttributeOptions(schema, 'user');
  assert.equal(
    fields.find((f) => schemaPath(f.path) === 'attributes/profile/email')?.dataType,
    'string',
  );
  assert.equal(fields.find((f) => f.path.at(-1) === 'groups')?.multiValued, true);
  assert.equal(fields.find((f) => f.path.at(-1) === 'mixed')?.dataType, 'unknown');
  assert.equal(fields.find((f) => f.path.at(-1) === 'missing')?.dataType, 'boolean');
  assert.deepEqual(parseSchemaPath('attributes/a~1b~0'), ['attributes', 'a/b~']);
  assert.equal(JSON.stringify(schema).includes('secret'), false);
  assert.equal(JSON.stringify(schema).includes('private@example'), false);
  assert.equal(
    accountAttributeOptions(schema, 'service').some((f) => f.path.at(-1) === 'profile'),
    false,
  );
});

test('schema merges partial observations and bounds inference per type', () => {
  const previous = inferAccountSchema([account({ optional: 'x', mail: 'a' })]);
  previous[0].attributes.find((f) => f.path.at(-1) === 'mail')!.label = 'Email address';
  const result = inferAccountSchema(
    Array.from({ length: 101 }, (_, i) => account(i === 100 ? { ignored: 'x' } : { mail: null })),
    previous,
  );
  assert.ok(result[0].attributes.some((f) => f.path.at(-1) === 'optional'));
  assert.equal(result[0].attributes.find((f) => f.path.at(-1) === 'mail')?.label, 'Email address');
  assert.equal(result[0].attributes.find((f) => f.path.at(-1) === 'mail')?.dataType, 'string');
  assert.equal(
    result[0].attributes.some((f) => f.path.at(-1) === 'ignored'),
    false,
  );
  assert.deepEqual(
    previous[0].attributes.find((f) => f.path.at(-1) === 'mail')?.dataType,
    'string',
  );
});

test('schema rejects duplicate, unsafe and invalid definitions', () => {
  const field = {
    path: ['attributes', 'mail'],
    label: 'Mail',
    dataType: 'string',
    multiValued: false,
  };
  for (const value of [
    null,
    {},
    [{ accountType: 'user', attributes: [field, field] }],
    [{ accountType: 'user', attributes: [{ ...field, path: ['attributes', '__proto__'] }] }],
    [{ accountType: 'user', attributes: [{ ...field, path: ['identityId'] }] }],
    [{ accountType: 'user', attributes: [{ ...field, multiValued: 'yes' }] }],
  ])
    assert.throws(() => validateAccountSchema(value));
});

test('SCIM detection reads one user page in large directories and skips groups', async () => {
  const calls: string[] = [];
  const connector = new ScimConnector(
    {
      baseUrl: 'https://example.com/scim',
      auth: 'bearer',
      usersPath: 'Users',
      groupsPath: 'Groups',
      aggregateGroups: true,
      pageSize: 100,
    },
    {
      tenant: 't',
      actor: 'a',
      secret: 'token',
      transport: async (input) => {
        calls.push(String(input));
        return json({
          totalResults: 1000000,
          startIndex: 1,
          Resources: [{ id: '1', userName: 'a', mail: 'a@example.com' }],
        });
      },
    },
  );
  assert.equal((await connector.sampleAccounts()).length, 1);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /Users\?/);
});

test('web service detection samples overrides without following pagination or importing memberships', async () => {
  const calls: string[] = [];
  const connector = new WebServicesConnector(
    {
      baseUrl: 'https://example.com/api',
      auth: 'none',
      operations: { aggregate: { enabled: true, method: 'GET', path: 'users' } },
      objectTypes: {
        accounts: [
          { key: 'user', label: 'Users' },
          {
            key: 'service',
            label: 'Service',
            operations: { aggregate: { enabled: true, method: 'GET', path: 'services' } },
          },
        ],
        entitlements: [{ key: 'group', label: 'Groups' }],
      },
    },
    {
      tenant: 't',
      actor: 'a',
      secret: '',
      transport: async (input) => {
        calls.push(String(input));
        return json({
          accounts: [account({ mail: 'a' })].map((a) => {
            const { accountType, ...rest } = a;
            return rest;
          }),
          authorizations: [],
          memberships: [],
          next: 'more',
        });
      },
    },
  );
  const sample = await connector.sampleAccounts();
  assert.equal(calls.length, 2);
  assert.equal(sample[1].accountType, 'service');
});

test('Entra detection samples users and principals without groups or membership requests', async () => {
  const calls: string[] = [];
  const connector = new EntraConnector(
    {
      directoryId: '11111111-1111-4111-8111-111111111111',
      clientId: '22222222-2222-4222-8222-222222222222',
      userProperties: [],
      groupProperties: [],
      objectTypes: {
        accounts: [
          { key: 'user', label: 'Users' },
          { key: 'service', label: 'Services', collection: 'entra-service-principals' },
        ],
        entitlements: [{ key: 'group', label: 'Groups' }],
      },
    },
    {
      tenant: 't',
      actor: 'a',
      secret: 'secret',
      transport: async (input) => {
        const url = String(input);
        calls.push(url);
        return json(
          url.includes('/token')
            ? { access_token: 'token' }
            : {
                value: [
                  { id: '1', userPrincipalName: 'a', displayName: 'App', accountEnabled: true },
                ],
                '@odata.nextLink': 'https://graph.microsoft.com/v1.0/users?$skip=100',
              },
        );
      },
    },
  );
  const sample = await connector.sampleAccounts();
  assert.equal(sample.length, 2);
  assert.equal(calls.length, 3);
  assert.equal(
    calls.some((url) => /groups|memberOf/.test(url)),
    false,
  );
});

test('CSV detection persists only schema with tenant scope and detects concurrent edits', async () => {
  const app = {
    id: 'app',
    tenantId: 'tenant',
    version: 1,
    status: 'active',
    connectorType: 'csv',
    connectorConfig: { delimiter: ',', idColumn: 'id', usernameColumn: 'name' },
    accountSchema: [],
  } as unknown as Application;
  let saved = 0;
  let conflict = false;
  const manager = {
    findOne: async (_entity: unknown, options: any) => {
      assert.equal(options.where.tenantId, 'tenant');
      return { ...app, version: options.lock && conflict ? 2 : 1 };
    },
    query: async (sql: string, params: unknown[]) => {
      assert.match(sql, /^SELECT ciphertext/);
      assert.deepEqual(params, ['tenant', 'app']);
      return [];
    },
    save: async (entity: unknown, value: Application) => {
      assert.equal(entity, Application);
      saved++;
      return { ...value, version: 2 };
    },
  };
  const context = {
    run: async (tenant: string, _request: unknown, work: (m: any) => unknown, actor: string) => {
      assert.equal(tenant, 'tenant');
      assert.equal(actor, 'actor');
      return work(manager);
    },
  };
  const service = new Applications(context as any, {} as any, {} as any, {} as any, {} as any);
  const result = await service.detectSchema(
    'tenant',
    'actor',
    'app',
    'id,name,department\n1,Alice,Finance',
  );
  assert.equal(result.sampledAccounts, 1);
  assert.ok(
    result.application.accountSchema[0].attributes.some(
      (field) => field.path.at(-1) === 'department',
    ),
  );
  assert.equal(saved, 1);
  conflict = true;
  await assert.rejects(
    service.detectSchema('tenant', 'actor', 'app', 'id,name\n1,Alice'),
    /Application changed/,
  );
  assert.equal(saved, 1);
});
