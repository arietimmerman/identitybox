import { emptyPolicyConfiguration } from '../../src/contracts/provisioning-policies';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { aggregationClient } from '../support/aggregation-fixture';
import { createApiTestClient, createTestSession } from '../support/api-fixture';

test(
  'identity configuration scopes types, attributes and mappings, and enforces matching target types',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource } = await import('../../src/platform/database/data-source');
    const { createApp } = await import('../../src/main');
    const { IdentityConfiguration } = await import(
      '../../src/modules/identities/identity-configuration.service'
    );
    const { replaceIdentityAttributes } = await import(
      '../../src/modules/identities/identity-attributes'
    );
    const admin = await adminSource().initialize();
    const app = await createApp();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Identity config ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Other identity config ${randomUUID()}`,
      ]);

      const { token } = await createTestSession(admin, tenant.id, true),
        { token: member } = await createTestSession(admin, tenant.id, false),
        { token: foreignToken } = await createTestSession(admin, other.id, true);
      await app.listen(0, '127.0.0.1');
      const origin = await app.getUrl();
      const request = aggregationClient(
        app,
        admin,
        tenant.id,
        createApiTestClient(origin, tenant.id, token),
      );
      const root = 'identity-configuration/types';
      assert.equal((await request(root, undefined, undefined, tenant.id, member)).status, 403);
      assert.deepEqual(
        (await request(root)).body.map((type: { key: string }) => type.key),
        ['human'],
      );
      const typeBody = {
        key: 'contingent-worker',
        displayName: 'Contingent worker',
        description: 'External workforce',
      };
      const created = await request(root, typeBody);
      assert.equal(created.status, 201);
      assert.equal((await request(root, typeBody)).status, 409);
      assert.equal((await request(root, { ...typeBody, key: 'bad/type' })).status, 400);
      assert.equal(
        (
          await request(
            `${root}/contingent-worker`,
            { ...typeBody, displayName: 'Contractor', version: created.body.version },
            'PUT',
          )
        ).status,
        200,
      );
      assert.equal(
        (
          await request(
            `${root}/contingent-worker`,
            { ...typeBody, version: created.body.version },
            'PUT',
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await request(
            `${root}/contingent-worker`,
            { ...typeBody, key: 'renamed', version: 2 },
            'PUT',
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await request(
            `${root}/contingent-worker/attributes`,
            undefined,
            undefined,
            other.id,
            foreignToken,
          )
        ).status,
        404,
      );
      for (const [key, dataType] of [
        ['human', 'string'],
        ['contingent-worker', 'number'],
      ]) {
        assert.equal(
          (
            await request(`${root}/${key}/attributes`, {
              key: 'department',
              displayName: 'Department',
              dataType,
            })
          ).status,
          201,
        );
      }
      assert.equal(
        (
          await request(`${root}/human/attributes`, {
            key: 'humanOnly',
            displayName: 'Human only',
            dataType: 'string',
          })
        ).status,
        201,
      );
      assert.equal((await request(`${root}/contingent-worker/attributes`)).body.length, 1);
      assert.equal(
        (
          await request(`${root}/contingent-worker/attributes`, {
            key: 'department',
            displayName: 'Duplicate',
            dataType: 'string',
          })
        ).status,
        409,
      );
      const [human] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Human') RETURNING id",
        [tenant.id],
      );
      const [contractor] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name,kind) VALUES($1,'Contractor','contingent-worker') RETURNING id",
        [tenant.id],
      );
      assert.equal(
        (await request(`${root}/contingent-worker/identities`)).body.items[0].id,
        contractor.id,
      );
      assert.ok(
        (await request(`${root}/human/identities`)).body.items.some(
          (identity: { id: string }) => identity.id === human.id,
        ),
      );
      assert.equal((await request(`${root}/human/identities?offset=100`)).body.items.length, 0);
      assert.equal((await request(`${root}/human/identities?offset=-1`)).status, 400);
      assert.equal(
        (
          await request(`${root}/human/attributes`, {
            key: 'requiredNew',
            displayName: 'Required',
            dataType: 'string',
            required: true,
          })
        ).status,
        400,
      );
      await assert.rejects(
        admin.query(
          "INSERT INTO identities(tenant_id,display_name,kind) VALUES($1,'Wrong tenant','contingent-worker')",
          [other.id],
        ),
      );
      const application = await request('applications', {
        name: 'CSV source',
        status: 'active',
        connectorType: 'csv',
        connectorConfig: { delimiter: ',', idColumn: 'id', usernameColumn: 'username' },
        missingAccountAction: 'keep',
      });
      assert.equal(application.status, 201);
      const appId = application.body.id;
      assert.equal(
        (
          await request(`applications/${appId}/aggregate`, {
            csv: 'id,username,department\n1,alice,42\n2,bob,Sales',
          })
        ).status,
        201,
      );
      const inventory = (await request(`applications/${appId}/inventory`)).body;
      const account = inventory.accounts[0];
      const mappingPath = `${root}/contingent-worker/applications/${appId}/mapping`;
      const rules = [
        {
          target: 'department',
          sourcePath: ['department'],
          missing: 'error',
          transforms: [{ op: 'number' }],
        },
      ];
      assert.deepEqual((await request(mappingPath)).body, { rules: [], version: 0 });
      assert.equal(
        (
          await request(
            mappingPath,
            { rules: [{ ...rules[0], target: 'humanOnly' }], version: 0 },
            'PUT',
          )
        ).status,
        400,
      );
      const saved = await request(mappingPath, { rules, version: 0 }, 'PUT');
      assert.equal(saved.status, 200);
      assert.equal((await request(mappingPath, { rules, version: 0 }, 'PUT')).status, 409);
      assert.deepEqual(
        (await request(`${root}/human/applications/${appId}/mapping`)).body.rules,
        [],
      );
      assert.equal(
        (
          await request(
            `${root}/human/applications/${appId}/mapping`,
            undefined,
            undefined,
            other.id,
            foreignToken,
          )
        ).status,
        404,
      );
      const evaluation = `${root}/contingent-worker/applications/${appId}/accounts/${account.id}`;
      assert.deepEqual((await request(`${evaluation}/preview`, {})).body.mapped, {
        department: 42,
      });
      assert.equal((await request(`${evaluation}/apply`, { identityId: human.id })).status, 400);
      assert.equal(
        (await request(`${evaluation}/apply`, { identityId: contractor.id })).status,
        201,
      );
      const [mapped] = await admin.query('SELECT attributes FROM identities WHERE id=$1', [
        contractor.id,
      ]);
      assert.deepEqual(mapped.attributes, { department: 42 });
      const configuration = app.get(IdentityConfiguration);
      await configuration.run(tenant.id, 'test', (m) =>
        replaceIdentityAttributes(m, tenant.id, contractor.id, { department: 7 }),
      );
      await assert.rejects(
        configuration.run(tenant.id, 'test', (m) =>
          replaceIdentityAttributes(m, tenant.id, contractor.id, { department: 'wrong type' }),
        ),
      );
      await configuration.run(tenant.id, 'test', (m) =>
        replaceIdentityAttributes(m, tenant.id, human.id, { department: 'Engineering' }),
      );
      const [raw] = await admin.query('SELECT attributes FROM accounts WHERE id=$1', [account.id]);
      assert.equal(raw.attributes.department, '42');
      const definition = (await request(`${root}/contingent-worker/attributes`)).body[0];
      const attributePath = `${root}/contingent-worker/attributes/${definition.id}`;
      const sourcePath = `${attributePath}/sources`;
      const existingSources = (await request(sourcePath)).body;
      assert.equal(existingSources.sources[0].applicationId, appId);
      assert.equal(
        (await request(sourcePath, undefined, undefined, other.id, foreignToken)).status,
        404,
      );
      assert.equal(
        (
          await request(
            attributePath,
            { ...definition, displayName: 'Department code' },
            'PUT',
            tenant.id,
            member,
          )
        ).status,
        403,
      );
      const changes = {
        key: definition.key,
        displayName: 'Department code',
        dataType: 'number',
        required: true,
        multiValued: false,
        hidden: true,
        section: ' Employment ',
        version: definition.version,
      };
      const edited = await request(attributePath, changes, 'PUT');
      assert.equal(edited.status, 200);
      assert.equal(edited.body.displayName, 'Department code');
      assert.equal(definition.hidden, false);
      assert.equal(definition.section, null);
      assert.equal(edited.body.hidden, true);
      assert.equal(edited.body.section, 'Employment');
      const presentation = (await request(`identities/${contractor.id}`)).body.definitions.find(
        (item: any) => item.id === definition.id,
      );
      assert.equal(presentation.hidden, true);
      assert.equal(presentation.section, 'Employment');
      assert.equal(
        (
          await request(
            attributePath,
            { ...changes, version: edited.body.version, hidden: 'yes' },
            'PUT',
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await request(
            attributePath,
            { ...changes, version: edited.body.version, section: 'x'.repeat(121) },
            'PUT',
          )
        ).status,
        400,
      );
      assert.equal((await request(attributePath, changes, 'PUT')).status, 409);
      assert.equal(
        (
          await request(
            attributePath,
            { ...changes, version: edited.body.version, dataType: 'string' },
            'PUT',
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await request(
            attributePath,
            { ...changes, version: edited.body.version, key: 'renamed' },
            'PUT',
          )
        ).status,
        400,
      );
      const sourcesBefore = (await request(sourcePath)).body;
      const secondApp = await request('applications', {
        name: 'Second source',
        status: 'active',
        connectorType: 'csv',
        connectorConfig: { delimiter: ',', idColumn: 'id', usernameColumn: 'username' },
        missingAccountAction: 'keep',
      });
      const sources = [
        {
          applicationId: appId,
          sourcePath: ['missingDepartment'],
          missing: 'skip',
          transforms: [],
        },
        {
          applicationId: appId,
          sourcePath: ['department'],
          missing: 'skip',
          transforms: [{ op: 'number' }],
        },
        {
          applicationId: secondApp.body.id,
          sourcePath: ['dept'],
          missing: 'skip',
          transforms: [{ op: 'number' }],
        },
      ];
      const savedSources = await request(
        sourcePath,
        { sources, revision: sourcesBefore.revision },
        'PUT',
      );
      assert.equal(savedSources.status, 200);
      assert.equal(savedSources.body.sources.length, 3);
      assert.equal(
        (await request(sourcePath, { sources: [], revision: sourcesBefore.revision }, 'PUT'))
          .status,
        409,
      );
      assert.equal(
        (
          await request(
            sourcePath,
            {
              sources: [...sources, { ...sources[0], applicationId: randomUUID() }],
              revision: savedSources.body.revision,
            },
            'PUT',
          )
        ).status,
        404,
      );
      assert.equal(
        (await request(sourcePath)).body.sources.length,
        3,
        'failed multi-application saves are atomic',
      );
      const scopedEvaluation = `${attributePath}/applications/${appId}/accounts/${account.id}`;
      assert.deepEqual((await request(`${scopedEvaluation}/preview`, {})).body.mapped, {
        department: 42,
      });
      assert.equal(
        (await request(`${scopedEvaluation}/apply`, { identityId: contractor.id })).status,
        201,
      );
      const draft = {
        applicationId: appId,
        sourcePath: ['department'],
        inputs: [{ name: 'dept', sourcePath: ['department'] }],
        missing: 'skip',
        transforms: [{ op: 'joinFields', fields: ['dept'], value: '' }, { op: 'number' }],
      };
      const refreshPath = `identities/${contractor.id}/refresh`;
      assert.equal((await request(refreshPath, {}, undefined, tenant.id, member)).status, 403);
      assert.equal((await request(refreshPath, {}, undefined, other.id, foreignToken)).status, 404);
      assert.equal((await request(`identities/${randomUUID()}/refresh`, {})).status, 404);
      await admin.query('UPDATE identities SET attributes=$2 WHERE id=$1', [
        contractor.id,
        { department: 7 },
      ]);
      await admin.query('UPDATE applications SET provisioning_policy=$2 WHERE id=$1', [
        secondApp.body.id,
        {
          ...emptyPolicyConfiguration(),
          attributeSyncPolicies: [
            {
              identityType: 'contingent-worker',
              accountType: 'user',
              mappings: [
                {
                  target: 'department',
                  sourcePath: ['department'],
                  missing: 'skip',
                  transforms: [],
                  enabled: true,
                },
              ],
              requiredAttributes: [],
            },
          ],
        },
      ]);
      const refreshed = await request(refreshPath, {});
      assert.equal(refreshed.status, 201);
      assert.equal(refreshed.body.attributes.department, 42);
      const refreshedDetail = (await request(`identities/${contractor.id}`)).body;
      assert.ok(
        refreshedDetail.provisioningOperations.some(
          (op: any) => op.applicationId === secondApp.body.id && op.action === 'update',
        ),
      );
      assert.ok(refreshedDetail.applications.some((app: any) => app.id === secondApp.body.id));
      assert.ok(refreshedDetail.provisioningOperations.every((op: any) => !('payload' in op)));
      assert.deepEqual((await request(`identities/${human.id}`)).body.provisioningOperations, []);
      await admin.query('UPDATE applications SET provisioning_policy=$2 WHERE id=$1', [
        secondApp.body.id,
        emptyPolicyConfiguration(),
      ]);
      const beforeDraft = (
        await admin.query('SELECT attributes, version FROM identities WHERE id=$1', [contractor.id])
      )[0];
      const draftResult = await request(`${attributePath}/test`, {
        accountId: account.id,
        source: draft,
      });
      assert.equal(draftResult.status, 201);
      assert.deepEqual(draftResult.body.mapped, { department: 42 });
      assert.equal(draftResult.body.steps.length, 2);
      assert.deepEqual(
        (
          await admin.query('SELECT attributes, version FROM identities WHERE id=$1', [
            contractor.id,
          ])
        )[0],
        beforeDraft,
      );
      assert.deepEqual(
        (await request(sourcePath)).body,
        savedSources.body,
        'draft preview does not persist mappings',
      );
      assert.equal(
        (
          await request(
            `${attributePath}/test`,
            { accountId: account.id, source: draft },
            undefined,
            tenant.id,
            member,
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await request(
            `${attributePath}/test`,
            { accountId: account.id, source: draft },
            undefined,
            other.id,
            foreignToken,
          )
        ).status,
        404,
      );
      assert.equal(
        (await request(`${attributePath}/test`, { accountId: randomUUID(), source: draft })).status,
        404,
      );

      // Mutations during the execution window must fail the final version checks.
      const { TransformService } = await import('../../src/platform/transforms/service');
      const transforms = app.get(TransformService);
      const originalEvaluate = transforms.evaluate.bind(transforms);
      try {
        transforms.evaluate = async (...args: Parameters<typeof originalEvaluate>) => {
          const result = await originalEvaluate(...args);
          await admin.query("UPDATE accounts SET username = username || '-changed' WHERE id=$1", [
            account.id,
          ]);
          return result;
        };
        assert.equal((await request(refreshPath, {})).status, 409);
        assert.equal(
          (await request(`${scopedEvaluation}/apply`, { identityId: contractor.id })).status,
          409,
        );
        assert.deepEqual(
          (
            await admin.query('SELECT attributes, version FROM identities WHERE id=$1', [
              contractor.id,
            ])
          )[0],
          beforeDraft,
        );
        transforms.evaluate = async (...args: Parameters<typeof originalEvaluate>) => {
          const result = await originalEvaluate(...args);
          await admin.query(
            'UPDATE identity_attribute_mappings SET rules=rules WHERE tenant_id=$1 AND application_id=$2',
            [tenant.id, appId],
          );
          return result;
        };
        assert.equal((await request(refreshPath, {})).status, 409);
        assert.equal(
          (await request(`${scopedEvaluation}/apply`, { identityId: contractor.id })).status,
          409,
        );
        transforms.evaluate = async () => {
          throw new Error('simulated execution failure');
        };
        assert.equal(
          (await request(`${scopedEvaluation}/apply`, { identityId: contractor.id })).status,
          500,
        );
        assert.deepEqual(
          (
            await admin.query('SELECT attributes, version FROM identities WHERE id=$1', [
              contractor.id,
            ])
          )[0],
          beforeDraft,
        );
      } finally {
        transforms.evaluate = originalEvaluate;
      }
      assert.equal(
        (await request(attributePath, { version: definition.version }, 'DELETE')).status,
        409,
      );
      assert.equal(
        (await request(attributePath, { version: edited.body.version }, 'DELETE')).status,
        200,
      );
      assert.equal((await request(sourcePath)).status, 404);
      assert.deepEqual((await request(mappingPath)).body.rules, []);
      assert.deepEqual(
        (await request(`${root}/contingent-worker/applications/${secondApp.body.id}/mapping`)).body
          .rules,
        [],
      );
      assert.deepEqual(
        (await admin.query('SELECT attributes FROM identities WHERE id=$1', [contractor.id]))[0]
          .attributes,
        {},
      );
      assert.deepEqual(
        (await admin.query('SELECT attributes FROM identities WHERE id=$1', [human.id]))[0]
          .attributes,
        { department: 'Engineering' },
      );
      assert.equal(
        (await admin.query('SELECT attributes FROM accounts WHERE id=$1', [account.id]))[0]
          .attributes.department,
        '42',
      );
      assert.ok(
        (
          await admin.query("SELECT id FROM identity_types WHERE tenant_id=$1 AND key='human'", [
            other.id,
          ])
        ).length,
      );
    } finally {
      await app.close();
      await admin.destroy();
    }
  },
);
