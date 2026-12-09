import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import { IdentityConfiguration } from '../../src/modules/identities/identity-configuration.service';
import { IdentityRefreshWorker } from '../../src/modules/identities/identity-refresh.worker';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import { evaluateSync, PreparedRule, RUNTIME_VERSION } from '../../src/platform/transforms/core';
import { TransformService } from '../../src/platform/transforms/service';

test(
  'durable refresh batches, concurrency, and lease recovery',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async (t) => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize();
    const source = new DataSource(databaseOptions());
    try {
      await admin.runMigrations({ transaction: 'all' });
      await source.initialize();
      const context = new TenantContext(source);
      let active = 0,
        maximum = 0;
      const transforms = {
        evaluatePrepared: async (_tenant: string, _actor: string, rules: PreparedRule[]) => {
          maximum = Math.max(maximum, ++active);
          try {
            await setImmediate();
            return evaluateSync(rules);
          } finally {
            active--;
          }
        },
      };
      const provisioning = new Provisioning(context, transforms as any, source);
      const configuration = new IdentityConfiguration(context, transforms as any, provisioning);
      const rules = [
        {
          target: 'label',
          sourcePath: ['department'],
          transforms: [{ op: 'uppercase' }],
          missing: 'error',
        },
        { target: 'summary', sourcePath: ['label'], transforms: [], missing: 'error' },
      ];
      async function fixture(count: number) {
        const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
          `Refresh ${randomUUID()}`,
        ]);
        await admin.query(
          `INSERT INTO identities(tenant_id,display_name,attributes)
        SELECT $1,'Identity ' || n,jsonb_build_object('department','engineering','preserved',n) FROM generate_series(1,$2::int) n`,
          [tenant.id, count],
        );
        await admin.query(
          `INSERT INTO identities(tenant_id,display_name,status,attributes) VALUES($1,'Inactive','inactive','{"department":"inactive"}')`,
          [tenant.id],
        );
        for (const key of ['department', 'label', 'summary'])
          await admin.query(
            `INSERT INTO identity_attribute_definitions(tenant_id,identity_type,key,display_name,data_type) VALUES($1,'human',$2,$2,'string')`,
            [tenant.id, key],
          );
        await admin.query(
          `INSERT INTO identity_attribute_refresh_plans(tenant_id,identity_type,rules) VALUES($1,'human',$2)`,
          [tenant.id, JSON.stringify(rules)],
        );
        return tenant.id as string;
      }
      const claim = async () =>
        (await source.query('SELECT * FROM claim_identity_refresh_batch()'))[0];
      const process = (item: any, service = configuration) =>
        service.processRefreshBatch(
          item.tenant_id,
          item.requested_by,
          item.identity_type,
          item.id,
          item.lease_token,
        );
      const readTask = async (id: string) =>
        (await admin.query('SELECT * FROM identity_refresh_tasks WHERE id=$1', [id]))[0];

      for (const withPlan of [false, true])
        await t.test(
          `source mappings and transforms refresh every batch ${withPlan ? 'before dependent refresh rules' : 'without a refresh plan'}`,
          async () => {
            const tenant = await fixture(125);
            if (!withPlan)
              await admin.query('DELETE FROM identity_attribute_refresh_plans WHERE tenant_id=$1', [
                tenant,
              ]);
            const [application] = await admin.query(
              "INSERT INTO applications(tenant_id,name) VALUES($1,'Mapped source') RETURNING id",
              [tenant],
            );
            await admin.query(
              `INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,attributes)
        SELECT tenant_id,$2,id,id::text,display_name,'{"team":"  sales  "}'::jsonb FROM identities WHERE tenant_id=$1`,
              [tenant, application.id],
            );
            await admin.query(
              "DELETE FROM accounts WHERE tenant_id=$1 AND identity_id IN (SELECT id FROM identities WHERE tenant_id=$1 AND attributes->>'preserved'='125')",
              [tenant],
            );
            await admin.query(
              `INSERT INTO identity_attribute_mappings(tenant_id,identity_type,application_id,rules) VALUES($1,'human',$2,$3)`,
              [
                tenant,
                application.id,
                JSON.stringify([
                  {
                    target: 'department',
                    sourcePath: ['team'],
                    transforms: [{ op: 'trim' }, { op: 'uppercase' }],
                    missing: 'error',
                  },
                ]),
              ],
            );
            const service = new IdentityConfiguration(
              context,
              new TransformService(),
              provisioning,
            );
            const task = await service.createRefreshTask(tenant, 'test:mappings', 'human');
            const worker = new IdentityRefreshWorker(source, service);
            try {
              await worker.drain();
            } finally {
              await worker.onModuleDestroy();
            }
            const result = await readTask(task.id);
            assert.equal(result.status, 'succeeded');
            assert.equal(result.processed_count, 125);
            const values = await admin.query(
              "SELECT attributes FROM identities WHERE tenant_id=$1 AND status='active'",
              [tenant],
            );
            assert.ok(
              values.every(
                (row: any) =>
                  row.attributes.department ===
                    (row.attributes.preserved === 125 ? 'engineering' : 'SALES') &&
                  row.attributes.preserved,
              ),
              'Linked source mappings must apply their ordered transforms; missing accounts preserve values',
            );
            assert.ok(
              values.every((row: any) =>
                withPlan
                  ? row.attributes.label === row.attributes.department.toUpperCase() &&
                    row.attributes.summary === row.attributes.label
                  : row.attributes.label === undefined,
              ),
            );
            assert.equal(
              (
                await admin.query(
                  "SELECT attributes->>'department' AS department FROM identities WHERE tenant_id=$1 AND status='inactive'",
                  [tenant],
                )
              )[0].department,
              'inactive',
            );
          },
        );

      await t.test(
        'mapping and dependent plan scripts use one runner call per stage per batch, with atomic failures',
        async (t) => {
          const tenant = await fixture(125);
          const [application] = await admin.query(
            "INSERT INTO applications(tenant_id,name) VALUES($1,'Scripted source') RETURNING id",
            [tenant],
          );
          await admin.query(
            `INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,attributes)
        SELECT tenant_id,$2,id,id::text,display_name,'{"team":"source value"}'::jsonb FROM identities WHERE tenant_id=$1 AND status='active'`,
            [tenant, application.id],
          );
          const script = {
            op: 'javascript',
            code: 'function transform(value) { return value.toUpperCase(); }',
            runtime: RUNTIME_VERSION,
          };
          await admin.query(
            `INSERT INTO identity_attribute_mappings(tenant_id,identity_type,application_id,rules) VALUES($1,'human',$2,$3)`,
            [
              tenant,
              application.id,
              JSON.stringify([
                {
                  target: 'department',
                  sourcePath: ['team'],
                  transforms: [script],
                  missing: 'error',
                },
              ]),
            ],
          );
          const planScript = {
            ...script,
            code: 'function transform(value) { return \"DONE:\" + value; }',
          };
          await admin.query(
            'UPDATE identity_attribute_refresh_plans SET rules=$2 WHERE tenant_id=$1',
            [tenant, JSON.stringify([rules[0], { ...rules[1], transforms: [planScript] }])],
          );
          const oldUrl = global.process.env.TRANSFORM_RUNNER_URL,
            oldToken = global.process.env.TRANSFORM_RUNNER_TOKEN;
          global.process.env.TRANSFORM_RUNNER_URL = 'http://127.0.0.1:9999';
          global.process.env.TRANSFORM_RUNNER_TOKEN = 'test-token-'.repeat(4);
          let requests = 0,
            fail = false;
          const sizes: number[] = [];
          t.mock.method(global, 'fetch', async (_url: unknown, options: any) => {
            requests++;
            const body = JSON.parse(options.body);
            assert.equal(body.tenantId, tenant);
            assert.equal(body.batch, true);
            sizes.push(body.records.length);
            const mapping = body.records[0].rules[0].target === 'department';
            for (const record of body.records) {
              assert.equal(record.rules[0].value, mapping ? 'source value' : 'SOURCE VALUE');
              assert.deepEqual(record.rules[0].transforms, [mapping ? script : planScript]);
            }
            return new Response(
              JSON.stringify(
                fail
                  ? { error: 'SCRIPT_ERROR' }
                  : {
                      mapped: Object.fromEntries(
                        body.records.map((record: any) => [
                          record.id,
                          mapping
                            ? { department: 'SOURCE VALUE' }
                            : { summary: 'DONE:SOURCE VALUE' },
                        ]),
                      ),
                      steps: [],
                      runtime: RUNTIME_VERSION,
                    },
              ),
              { status: fail ? 422 : 200 },
            );
          });
          try {
            const service = new IdentityConfiguration(
              context,
              new TransformService(),
              provisioning,
            );
            const task = await service.createRefreshTask(tenant, 'test:script', 'human');
            const worker = new IdentityRefreshWorker(source, service);
            try {
              await worker.drain();
            } finally {
              await worker.onModuleDestroy();
            }
            assert.equal((await readTask(task.id)).status, 'succeeded');
            const before = await admin.query(
              "SELECT attributes,version FROM identities WHERE tenant_id=$1 AND status='active' ORDER BY id",
              [tenant],
            );
            assert.equal(before[0].attributes.department, 'SOURCE VALUE');
            assert.equal(before.length, 125);
            assert.ok(
              before.every(
                (row: any) =>
                  row.attributes.department === 'SOURCE VALUE' &&
                  row.attributes.summary === 'DONE:SOURCE VALUE',
              ),
            );
            assert.deepEqual(sizes, [50, 50, 50, 50, 25, 25]);
            fail = true;
            const failed = await service.createRefreshTask(tenant, 'test:script', 'human');
            await assert.rejects(process(await claim(), service), /Custom transform failed/);
            assert.equal((await readTask(failed.id)).status, 'failed');
            assert.match((await readTask(failed.id)).error, /Custom transform failed/);
            assert.deepEqual(
              await admin.query(
                "SELECT attributes,version FROM identities WHERE tenant_id=$1 AND status='active' ORDER BY id",
                [tenant],
              ),
              before,
            );
            assert.equal(requests, 7);
          } finally {
            if (oldUrl === undefined) delete global.process.env.TRANSFORM_RUNNER_URL;
            else global.process.env.TRANSFORM_RUNNER_URL = oldUrl;
            if (oldToken === undefined) delete global.process.env.TRANSFORM_RUNNER_TOKEN;
            else global.process.env.TRANSFORM_RUNNER_TOKEN = oldToken;
          }
        },
      );

      await t.test(
        '125 identities complete automatically; rules stay ordered and writes are audited with the original actor',
        async () => {
          const tenant = await fixture(125);
          const other = await fixture(1);
          const [application] = await admin.query(
            `INSERT INTO applications(tenant_id,name,connector_type,provisioning_policy) VALUES($1,'Target','csv','{"defaultAccountType":"user","accountPolicies":[{"enabled":true,"accountType":"user"}],"lifecyclePolicies":[],"attributeSyncPolicies":[]}') RETURNING id`,
            [tenant],
          );
          const task = await configuration.createRefreshTask(tenant, 'test:refresh', 'human');
          await assert.rejects(
            configuration.createRefreshTask(tenant, 'test:refresh', 'human'),
            /already active/,
          );
          assert.equal(
            (await configuration.runRefreshTask(tenant, 'test:refresh', 'human', task.id)).status,
            'queued',
          );
          const worker = new IdentityRefreshWorker(source, configuration);
          try {
            await worker.drain();
          } finally {
            await worker.onModuleDestroy();
          }
          const result = await readTask(task.id);
          assert.equal(result.status, 'succeeded');
          assert.equal(result.processed_count, 125);
          assert.equal(result.total_count, 125);
          assert.ok(result.finished_at);
          assert.equal(result.lease_token, null);
          assert.ok(maximum > 1 && maximum <= 4);
          const values = await admin.query(
            "SELECT attributes FROM identities WHERE tenant_id=$1 AND status='active'",
            [tenant],
          );
          assert.equal(values.length, 125);
          assert.ok(
            values.every(
              (row: any) =>
                row.attributes.label === 'ENGINEERING' &&
                row.attributes.summary === 'ENGINEERING' &&
                row.attributes.preserved,
            ),
          );
          assert.equal(
            (
              await admin.query(
                "SELECT count(*)::int AS count FROM identities WHERE (tenant_id=$1 OR status='inactive') AND attributes ? 'label'",
                [other],
              )
            )[0].count,
            0,
          );
          assert.equal(
            (
              await admin.query(
                'SELECT count(*)::int AS count FROM provisioning_operations WHERE tenant_id=$1 AND application_id=$2',
                [tenant, application.id],
              )
            )[0].count,
            125,
          );
          const audit = await admin.query(
            "SELECT actor,after_data->>'processed_count' AS processed FROM audit_events WHERE entity_id=$1 AND after_data->>'status' IN ('queued','succeeded') ORDER BY sequence",
            [task.id],
          );
          assert.deepEqual(
            audit.map((row: any) => Number(row.processed)),
            [0, 50, 100, 125],
          );
          assert.ok(audit.every((row: any) => row.actor === 'test:refresh'));
        },
      );

      await t.test(
        'an abandoned lease is reclaimed; the old worker cannot commit or mark its replacement failed',
        async () => {
          const tenant = await fixture(1);
          const task = await configuration.createRefreshTask(tenant, 'test:recovery', 'human');
          const old = await claim();
          assert.equal(old.id, task.id);
          assert.equal(await claim(), undefined);
          await admin.query(
            "UPDATE identity_refresh_tasks SET lease_expires_at=now()-interval '1 second' WHERE id=$1",
            [task.id],
          );
          const replacement = await claim();
          assert.notEqual(replacement.lease_token, old.lease_token);
          await process(old);
          assert.equal((await readTask(task.id)).processed_count, 0);
          // Lose a lease after reading, while transforms are in flight.
          const staleService = new IdentityConfiguration(
            context,
            {
              evaluatePrepared: async () => {
                await admin.query('UPDATE identity_refresh_tasks SET lease_token=$2 WHERE id=$1', [
                  task.id,
                  randomUUID(),
                ]);
                throw new Error('old worker failed');
              },
            } as any,
            provisioning,
          );
          await assert.rejects(process(replacement, staleService), /old worker failed/);
          assert.equal((await readTask(task.id)).status, 'running');
          await admin.query(
            "UPDATE identity_refresh_tasks SET lease_expires_at=now()-interval '1 second' WHERE id=$1",
            [task.id],
          );
          const expiredDuringWork = await claim();
          let replaced = false;
          const replacedService = new IdentityConfiguration(
            context,
            {
              evaluatePrepared: async (
                _tenant: string,
                _actor: string,
                prepared: PreparedRule[],
              ) => {
                if (!replaced) {
                  replaced = true;
                  await admin.query(
                    'UPDATE identity_refresh_tasks SET lease_token=$2 WHERE id=$1',
                    [task.id, randomUUID()],
                  );
                }
                return evaluateSync(prepared);
              },
            } as any,
            provisioning,
          );
          await process(expiredDuringWork, replacedService);
          assert.equal((await readTask(task.id)).processed_count, 0);
          assert.equal(
            (
              await admin.query(
                "SELECT count(*)::int AS count FROM identities WHERE tenant_id=$1 AND attributes ? 'label'",
                [tenant],
              )
            )[0].count,
            0,
          );
          await admin.query(
            "UPDATE identity_refresh_tasks SET lease_expires_at=now()-interval '1 second' WHERE id=$1",
            [task.id],
          );
          await process(await claim());
          assert.equal((await readTask(task.id)).status, 'succeeded');
        },
      );

      await t.test(
        'concurrent identity edits roll back the entire batch and preserve the cursor',
        async () => {
          const tenant = await fixture(2);
          const task = await configuration.createRefreshTask(tenant, 'test:conflict', 'human');
          let changed = false;
          const service = new IdentityConfiguration(
            context,
            {
              evaluatePrepared: async (
                _tenant: string,
                _actor: string,
                prepared: PreparedRule[],
              ) => {
                if (!changed) {
                  changed = true;
                  await admin.query(
                    'UPDATE identities SET attributes=attributes || \'{"department":"edited"}\' WHERE id=(SELECT id FROM identities WHERE tenant_id=$1 AND status=\'active\' ORDER BY id LIMIT 1)',
                    [tenant],
                  );
                }
                return evaluateSync(prepared);
              },
            } as any,
            provisioning,
          );
          await assert.rejects(process(await claim(), service), /Identity changed/);
          const result = await readTask(task.id);
          assert.equal(result.status, 'failed');
          assert.equal(result.processed_count, 0);
          assert.equal(result.last_identity_id, null);
          assert.equal(
            (
              await admin.query(
                "SELECT count(*)::int AS count FROM identities WHERE tenant_id=$1 AND attributes ? 'label'",
                [tenant],
              )
            )[0].count,
            0,
          );
        },
      );

      await t.test('empty tasks finish without a special manual batch', async () => {
        const tenant = await fixture(0);
        const task = await configuration.createRefreshTask(tenant, 'test:empty', 'human');
        await process(await claim());
        const result = await readTask(task.id);
        assert.equal(result.status, 'succeeded');
        assert.equal(result.processed_count, 0);
      });

      await t.test(
        'exact batch boundaries finish without another batch, and two workers cannot claim the same task',
        async () => {
          const tenant = await fixture(50);
          const task = await configuration.createRefreshTask(tenant, 'test:boundary', 'human');
          const claims = (await Promise.all([claim(), claim()])).filter(Boolean);
          assert.equal(claims.length, 1);
          assert.equal(claims[0].id, task.id);
          await process(claims[0]);
          assert.equal((await readTask(task.id)).status, 'succeeded');
          assert.equal((await readTask(task.id)).processed_count, 50);
          assert.equal(await claim(), undefined);
        },
      );

      await t.test(
        'source account selection is deterministic and dependent rules use the refreshed value',
        async () => {
          const tenant = await fixture(1);
          const [identity] = await admin.query(
            "SELECT id FROM identities WHERE tenant_id=$1 AND status='active'",
            [tenant],
          );
          const [application] = await admin.query(
            "INSERT INTO applications(tenant_id,name) VALUES($1,'Source') RETURNING id",
            [tenant],
          );
          await admin.query(
            `INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,attributes)
        SELECT $1,$2,$3,n::text,'account ' || n,jsonb_build_object('department','source ' || n) FROM generate_series(1,1000) n`,
            [tenant, application.id, identity.id],
          );
          const [first] = await admin.query(
            'SELECT attributes FROM accounts WHERE tenant_id=$1 ORDER BY id LIMIT 1',
            [tenant],
          );
          await admin.query(
            'UPDATE identity_attribute_refresh_plans SET rules=$2 WHERE tenant_id=$1',
            [tenant, JSON.stringify([{ ...rules[0], applicationId: application.id }, rules[1]])],
          );
          const task = await configuration.createRefreshTask(tenant, 'test:source', 'human');
          await process(await claim());
          const [result] = await admin.query('SELECT attributes FROM identities WHERE id=$1', [
            identity.id,
          ]);
          assert.equal(result.attributes.label, first.attributes.department.toUpperCase());
          assert.equal(result.attributes.summary, result.attributes.label);
          assert.equal((await readTask(task.id)).status, 'succeeded');
        },
      );

      await t.test(
        'transform errors fail the task without partial writes or further batches',
        async () => {
          const tenant = await fixture(51);
          const task = await configuration.createRefreshTask(tenant, 'test:failure', 'human');
          const service = new IdentityConfiguration(
            context,
            {
              evaluatePrepared: async () => {
                throw new Error('invalid transform');
              },
            } as any,
            provisioning,
          );
          await assert.rejects(process(await claim(), service), /invalid transform/);
          assert.equal((await readTask(task.id)).status, 'failed');
          assert.equal((await readTask(task.id)).processed_count, 0);
          assert.equal(await claim(), undefined);
          assert.equal(
            (
              await admin.query(
                "SELECT count(*)::int AS count FROM identities WHERE tenant_id=$1 AND attributes ? 'label'",
                [tenant],
              )
            )[0].count,
            0,
          );
        },
      );
    } finally {
      if (source.isInitialized) await source.destroy();
      await admin.destroy();
    }
  },
);
