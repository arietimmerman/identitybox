import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { finishAggregation, stageAndPublish } from '../support/aggregation-fixture';
import { createApiTestClient, createTestSession } from '../support/api-fixture';

test(
  'application onboarding API, atomic aggregation, secrets, mapping and isolation',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async (t) => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.NODE_ENV = 'development';
    process.env.OIDC_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createApp } = await import('../../src/main');
    const admin = await adminSource().initialize();
    const app = await createApp();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Onboarding ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Other ${randomUUID()}`,
      ]);

      const { token } = await createTestSession(admin, tenant.id, true),
        { token: member } = await createTestSession(admin, tenant.id, false),
        { token: otherToken } = await createTestSession(admin, other.id, true);
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      const client = createApiTestClient(base, tenant.id, token);
      const request: typeof client = async (...args) => {
        const response = await client(...args);
        if (args[0].endsWith('/aggregate') && response.status === 201) {
          assert.equal(response.body.status, 'queued');
          response.body = await finishAggregation(app, admin, tenant.id, response.body.id);
        }
        return response;
      };
      assert.equal(
        (await request('applications', undefined, undefined, tenant.id, member)).status,
        403,
      );
      const body = {
        name: 'CSV people',
        description: 'Test',
        status: 'active',
        connectorType: 'csv',
        connectorConfig: {
          delimiter: ',',
          idColumn: 'id',
          usernameColumn: 'name',
          groupsColumn: 'groups',
          groupSeparator: '|',
        },
        missingAccountAction: 'keep',
      };
      const created = await request('applications', body);
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const id = created.body.id;
      assert.equal(
        (await request(`applications/${id}/inventory`, undefined, undefined, other.id, otherToken))
          .status,
        404,
      );
      const csv =
        'id,name,groups,department,note\n1,Alice,Readers|Editors, IT ,' +
        'x'.repeat(120000) +
        '\n2,Bob,Readers,Sales,notes';
      const imported = await request(`applications/${id}/aggregate`, { csv });
      assert.equal(imported.status, 201, JSON.stringify(imported.body));
      assert.equal(imported.body.account_count, 2);
      let inventory = (await request(`applications/${id}/inventory`)).body;
      const account = inventory.accounts.find((a: any) => a.externalId === '1');
      assert.equal(account.attributes.department, ' IT ');
      assert.equal(inventory.authorizationCount, 2);
      for (const [kind, count] of [
        ['accounts', 2],
        ['entitlements', 2],
        ['memberships', 3],
      ] as const) {
        const exported = await request(`applications/${id}/export?kind=${kind}`);
        assert.equal(exported.status, 200);
        assert.equal(exported.body.count, count);
        assert.equal(exported.body.nextCursor, null);
        assert.ok(exported.body.filename.endsWith(`-${kind}.csv`));
        assert.ok(exported.body.header.includes('"id"'));
      }
      assert.equal(
        (await request(`applications/${id}/export`, undefined, undefined, tenant.id, member))
          .status,
        403,
      );
      assert.equal(
        (await request(`applications/${id}/export`, undefined, undefined, other.id, otherToken))
          .status,
        404,
      );
      assert.equal((await request(`applications/${id}/export?kind=invalid`)).status, 400);
      assert.equal((await request(`applications/${id}/export?after=invalid`)).status, 400);
      assert.deepEqual(
        inventory.accountEntitlements
          .filter((edge: { accountId: string }) => edge.accountId === account.id)
          .map((edge: { name: string }) => edge.name)
          .sort(),
        ['Editors', 'Readers'],
      );
      assert.equal(
        (await request(`applications/${id}/inventory?offset=100`)).body.accountEntitlements.length,
        0,
      );
      assert.equal(
        (
          await request(`applications/${id}/aggregate`, {
            csv: 'id,name,groups,department\n1,Alice,Readers,IT\n1,Duplicate,Readers,IT',
          })
        ).body.taskStatus,
        'failed',
      );
      inventory = (await request(`applications/${id}/inventory`)).body;
      assert.equal(
        inventory.accounts.find((a: any) => a.id === account.id).attributes.note.length,
        120000,
      );
      assert.equal(inventory.runs[0].status, 'failed');
      // A failure after account upsert still rolls back the entire inventory write.
      const { Applications } = await import('../../src/modules/applications/applications.service');
      const service = app.get(Applications);
      await assert.rejects(
        service.run(tenant.id, 'test:rollback', async (m) => {
          const application = await service.find(m, tenant.id, id);
          await stageAndPublish(m, tenant.id, id, application, {
            accounts: [
              {
                externalId: '1',
                username: 'Should roll back',
                status: 'active',
                attributes: { bad: true },
              },
            ],
            authorizations: [{ externalId: 'invalid', name: '', kind: 'group', attributes: {} }],
            memberships: [],
          });
        }),
      );
      assert.equal(
        (await request(`applications/${id}/inventory`)).body.accounts.find(
          (a: any) => a.id === account.id,
        ).username,
        'Alice',
      );
      const definition = await request('identity-configuration/types/human/attributes', {
        key: 'department',
        displayName: 'Department',
        dataType: 'string',
      });
      assert.equal(definition.status, 201);
      const mappings = [
        {
          target: 'department',
          sourcePath: ['department'],
          transforms: [{ op: 'trim' }, { op: 'lowercase' }],
          missing: 'error',
        },
      ];
      const mappingBase = `identity-configuration/types/human/applications/${id}`;
      assert.equal(
        (await request(`${mappingBase}/mapping`, { rules: mappings, version: 0 }, 'PUT')).status,
        200,
      );
      const updated = await request(
        `applications/${id}`,
        {
          ...body,
          description: 'Updated description',
          version: (await request(`applications/${id}`)).body.version,
        },
        'PUT',
      );
      assert.equal(updated.status, 200, JSON.stringify(updated.body));
      assert.equal(
        (await request(`applications/${id}`, { ...body, version: created.body.version }, 'PUT'))
          .status,
        409,
      );
      const preview = await request(`${mappingBase}/accounts/${account.id}/preview`, {});
      assert.deepEqual(preview.body.mapped, { department: 'it' });
      const [identity] = await admin.query(
        'INSERT INTO identities(tenant_id,display_name) VALUES($1,$2) RETURNING id',
        [tenant.id, 'Alice'],
      );
      const [foreignIdentity] = await admin.query(
        'INSERT INTO identities(tenant_id,display_name) VALUES($1,$2) RETURNING id',
        [other.id, 'Other'],
      );
      assert.equal(
        (
          await request(`${mappingBase}/accounts/${account.id}/apply`, {
            identityId: foreignIdentity.id,
          })
        ).status,
        404,
      );
      assert.equal(
        (await request(`${mappingBase}/accounts/${account.id}/apply`, { identityId: identity.id }))
          .status,
        201,
      );
      const [mapped] = await admin.query('SELECT attributes FROM identities WHERE id=$1', [
        identity.id,
      ]);
      assert.deepEqual(mapped.attributes, { department: 'it' });
      const repeated = await request(`applications/${id}/aggregate`, {
        csv: 'id,name,groups,department\n1,Alice renamed,Readers,HR',
      });
      assert.equal(repeated.status, 201);
      inventory = (await request(`applications/${id}/inventory`)).body;
      assert.equal(inventory.accountCount, 2);
      const refreshed = inventory.accounts.find((a: any) => a.id === account.id);
      assert.equal(refreshed.identityId, identity.id);
      assert.equal(refreshed.attributes.note, undefined);
      assert.equal(
        (
          await admin.query('SELECT * FROM account_authorizations WHERE account_id=$1', [
            account.id,
          ])
        ).length,
        1,
      );
      assert.deepEqual(
        inventory.accountEntitlements
          .filter((edge: { accountId: string }) => edge.accountId === account.id)
          .map((edge: { name: string }) => edge.name),
        ['Readers'],
      );
      assert.equal(
        (
          await request(
            `applications/${id}`,
            {
              ...body,
              missingAccountAction: 'disable',
              version: (await request(`applications/${id}`)).body.version,
            },
            'PUT',
          )
        ).status,
        200,
      );
      assert.equal(
        (
          await request(`applications/${id}/aggregate`, {
            csv: 'id,name,groups,department\n1,Alice,Readers,HR',
          })
        ).status,
        201,
      );
      inventory = (await request(`applications/${id}/inventory`)).body;
      assert.equal(inventory.accounts.find((a: any) => a.externalId === '2').status, 'disabled');
      assert.equal(
        inventory.authorizations.find((a: any) => a.name === 'Editors').status,
        'inactive',
      );
      const secret = 'super-secret-entra-credential';
      const entra = await request('applications', {
        ...body,
        name: 'Entra',
        connectorType: 'entra',
        connectorConfig: {
          directoryId: randomUUID(),
          clientId: randomUUID(),
          userProperties: ['department'],
          groupProperties: [],
        },
        clientSecret: secret,
      });
      assert.equal(entra.status, 201, JSON.stringify(entra.body));
      assert.ok(!JSON.stringify(entra.body).includes(secret));
      const scimBody = {
        ...body,
        name: 'SCIM people',
        connectorType: 'scim',
        connectorConfig: {
          baseUrl: 'https://example.com/scim/v2',
          auth: 'bearer',
          usersPath: 'Users',
          groupsPath: 'Groups',
          pageSize: 100,
          aggregateGroups: true,
        },
        clientSecret: secret,
      };
      const scim = await request('applications', scimBody);
      assert.equal(scim.status, 201, JSON.stringify(scim.body));
      assert.ok(!JSON.stringify(scim.body).includes(secret));
      const retained = await request(
        `applications/${scim.body.id}`,
        { ...scimBody, clientSecret: undefined, version: scim.body.version },
        'PUT',
      );
      assert.equal(retained.status, 200);
      assert.equal(
        (
          await request(
            `applications/${scim.body.id}`,
            {
              ...scimBody,
              version: retained.body.version,
              connectorConfig: {
                ...scimBody.connectorConfig,
                baseUrl: 'https://other.example/scim',
              },
            },
            'PUT',
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await request('applications', {
            ...scimBody,
            name: 'Missing token',
            clientSecret: undefined,
          })
        ).status,
        400,
      );
      const webBody = {
        ...body,
        name: 'Web services',
        connectorType: 'webservices',
        connectorConfig: {
          baseUrl: 'https://example.com/api',
          auth: 'none',
          operations: {
            aggregate: {
              enabled: true,
              method: 'GET',
              path: 'users',
              responseScript: 'function transform(c) { return c.response.body; }',
            },
          },
        },
      };
      const web = await request('applications', webBody);
      assert.equal(web.status, 201, JSON.stringify(web.body));
      assert.equal(
        (
          await request('applications', {
            ...webBody,
            name: 'Invalid operation',
            connectorConfig: {
              ...webBody.connectorConfig,
              operations: {
                aggregate: { enabled: true, method: 'GET', path: 'https://other.example/users' },
              },
            },
          })
        ).status,
        400,
      );

      const [stored] = await admin.query(
        'SELECT ciphertext FROM application_secrets WHERE application_id=$1',
        [entra.body.id],
      );
      assert.ok(stored.ciphertext && !stored.ciphertext.includes(secret));
      const audit = JSON.stringify(
        await admin.query(
          "SELECT before_data,after_data FROM audit_events WHERE tenant_id=$1 AND entity_type='application_secrets'",
          [tenant.id],
        ),
      );
      assert.ok(!audit.includes('ciphertext'));
      assert.ok(!audit.includes(secret));
      const originalFetch = globalThis.fetch;
      let failMemberships = false;
      const transport: typeof fetch = async (input, init) => {
        const url = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        );
        const json = (value: unknown, status = 200) =>
          new Response(JSON.stringify(value), { status });
        if (url.hostname === 'login.microsoftonline.com') {
          assert.equal(new URLSearchParams(String(init?.body)).get('client_secret'), secret);
          return json({ access_token: 'test-graph-token' });
        }
        if (url.hostname !== 'graph.microsoft.com') return originalFetch(input, init);
        if (url.pathname === '/v1.0/users')
          return json({
            value: [
              {
                id: 'entra-user',
                userPrincipalName: failMemberships
                  ? 'must-not-commit@example.test'
                  : 'entra@example.test',
                accountEnabled: true,
                department: 'Engineering',
                profile: { office: 'Remote' },
              },
            ],
          });
        if (url.pathname === '/v1.0/groups')
          return json({ value: [{ id: 'entra-group', displayName: 'Engineering readers' }] });
        if (url.pathname === '/v1.0/groups/entra-group/members')
          return failMemberships
            ? json({ error: 'denied' }, 403)
            : json({ value: [{ id: 'entra-user' }] });
        throw new Error(`Unexpected Graph request path: ${url.pathname}`);
      };
      const mockedFetch = t.mock.method(globalThis, 'fetch', transport);
      try {
        assert.equal(
          (await request(`applications/${entra.body.id}/aggregate`, { csv })).status,
          400,
        );
        const importedEntra = await request(`applications/${entra.body.id}/aggregate`, {});
        assert.equal(importedEntra.status, 201, JSON.stringify(importedEntra.body));
        assert.equal(importedEntra.body.account_count, 1);
        assert.equal(importedEntra.body.authorization_count, 1);
        assert.equal(importedEntra.body.membership_count, 1);
        const entraInventory = (await request(`applications/${entra.body.id}/inventory`)).body;
        assert.deepEqual(entraInventory.accounts[0].attributes.profile, { office: 'Remote' });
        assert.equal(entraInventory.accountEntitlements[0].name, 'Engineering readers');
        failMemberships = true;
        assert.equal(
          (await request(`applications/${entra.body.id}/aggregate`, {})).body.taskStatus,
          'failed',
        );
        const unchanged = (await request(`applications/${entra.body.id}/inventory`)).body;
        assert.equal(unchanged.accounts[0].username, 'entra@example.test');
        assert.equal(unchanged.accounts[0].id, entraInventory.accounts[0].id);
        assert.equal(unchanged.runs[0].status, 'failed');
        assert.equal(unchanged.accountEntitlements.length, 1);
      } finally {
        mockedFetch.mock.restore();
      }
      await t.test(
        'typed CSV onboarding, inventory filters, immutable type keys and tenant isolation',
        async () => {
          const typedBody = {
            ...body,
            name: 'Typed CSV',
            connectorConfig: {
              delimiter: ',',
              idColumn: 'id',
              usernameColumn: 'name',
              accountTypeColumn: 'type',
              objectTypes: {
                accounts: [
                  { key: 'user', label: 'People' },
                  { key: 'service', label: 'Service accounts', correlate: false },
                ],
                entitlements: [
                  { key: 'group', label: 'Groups' },
                  { key: 'role', label: 'Roles' },
                ],
              },
              entitlementColumns: [
                { type: 'group', column: 'groups', separator: '|' },
                { type: 'role', column: 'roles', separator: '|' },
              ],
            },
          };
          const created = await request('applications', typedBody);
          assert.equal(created.status, 201, JSON.stringify(created.body));
          const typedId = created.body.id;
          const imported = await request(`applications/${typedId}/aggregate`, {
            csv: 'id,name,type,groups,roles\nsame,Alice,user,same,\nsame,Automation,service,,same',
          });
          assert.equal(imported.status, 201, JSON.stringify(imported.body));
          assert.equal(imported.body.account_count, 2);
          const filtered = await request(
            `applications/${typedId}/inventory?accountType=service&entitlementType=role`,
          );
          assert.equal(filtered.body.accountCount, 1);
          assert.equal(filtered.body.authorizationCount, 1);
          assert.equal(filtered.body.accounts[0].accountType, 'service');
          assert.equal(filtered.body.authorizations[0].kind, 'role');
          assert.equal(filtered.body.accountEntitlements.length, 1);
          const accounts = await request(`accounts?applicationId=${typedId}&accountType=user`);
          assert.equal(accounts.status, 200);
          assert.equal(accounts.body.total, 1);
          assert.equal(accounts.body.items[0].username, 'Alice');
          assert.equal(accounts.body.typeOptions.length, 2);
          assert.equal(
            (
              await request(
                `applications/${typedId}/inventory`,
                undefined,
                undefined,
                other.id,
                otherToken,
              )
            ).status,
            404,
          );
          const changed = await request(
            `applications/${typedId}`,
            {
              ...typedBody,
              version: (await request(`applications/${typedId}`)).body.version,
              connectorConfig: {
                ...typedBody.connectorConfig,
                objectTypes: {
                  ...typedBody.connectorConfig.objectTypes,
                  accounts: [{ key: 'user', label: 'People' }],
                },
              },
            },
            'PUT',
          );
          assert.equal(changed.status, 400);
        },
      );
      await t.test(
        'entitlement members are searched and paginated without expanding the catalog',
        async () => {
          const entitlementId = inventory.authorizations.find(
            (item: any) => item.name === 'Readers',
          ).id;
          await admin.query(
            `INSERT INTO accounts(tenant_id,application_id,external_id,username,status)
        SELECT $1,$2,'bulk-' || n,'Bulk member','active' FROM generate_series(1,2001) n`,
            [tenant.id, id],
          );
          await admin.query(
            `INSERT INTO account_authorizations(tenant_id,application_id,account_id,authorization_id,source)
        SELECT tenant_id,application_id,id,$3,'csv' FROM accounts
        WHERE tenant_id=$1 AND application_id=$2 AND external_id LIKE 'bulk-%'`,
            [tenant.id, id, entitlementId],
          );
          const catalog = await request('applications/entitlements');
          const entitlement = catalog.body.items.find((item: any) => item.id === entitlementId);
          assert.equal(entitlement.memberCount, 2002);
          assert.equal(entitlement.members, undefined);
          const path = `applications/entitlements/${entitlementId}/members`;
          const first = await request(path);
          assert.equal(first.status, 200);
          assert.equal(first.body.total, 2002);
          assert.equal(first.body.items.length, 50);
          assert.equal(first.body.limit, 50);
          assert.deepEqual(Object.keys(first.body.items[0]).sort(), [
            'accountType',
            'externalId',
            'id',
            'kind',
            'status',
            'username',
          ]);
          const second = await request(path + '?offset=50');
          assert.equal(second.body.items.length, 50);
          assert.ok(
            second.body.items.every(
              (item: any) => !first.body.items.some((previous: any) => previous.id === item.id),
            ),
          );
          assert.deepEqual((await request(path)).body.items, first.body.items);
          assert.equal((await request(path + '?offset=2000')).body.items.length, 2);
          assert.equal((await request(path + '?offset=2050')).body.items.length, 0);
          const search = await request(path + '?search=BULK-2001');
          assert.equal(search.body.total, 1);
          assert.equal(search.body.items[0].externalId, 'bulk-2001');
          assert.equal((await request(path + '?search=Bulk%20member')).body.total, 2001);
          assert.equal((await request(path + '?search=%25')).body.total, 0);
          assert.equal((await request(path + '?offset=-1')).status, 400);
          assert.equal((await request(path + '?offset=1.5')).status, 400);
          assert.equal((await request(path + '?search=' + 'a'.repeat(201))).status, 400);
          assert.equal(
            (await request(path, undefined, undefined, other.id, otherToken)).status,
            404,
          );
          assert.equal((await request(path, undefined, undefined, tenant.id, member)).status, 403);
        },
      );
      assert.deepEqual(
        (
          await request('applications', undefined, undefined, other.id, otherToken)
        ).body.items.filter(
          (application: { connectorType: string }) => application.connectorType !== 'platform',
        ),
        [],
      );
    } finally {
      await app.close();
      await admin.destroy();
    }
  },
);
