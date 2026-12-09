import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { Account, AccountAuthorization } from '../../src/modules/applications/account.entities';
import { Application } from '../../src/modules/applications/application.entity';
import { Applications } from '../../src/modules/applications/applications.service';
import { InventoryBatch } from '../../src/modules/applications/connectors/connector.types';
import { exportInventoryPage } from '../../src/modules/applications/inventory-export';
import { AuthGuard } from '../../src/modules/authentication/auth.guard';
import { TenantAdminGuard } from '../../src/modules/authentication/tenant-admin.guard';
import { HistoryQuery } from '../../src/modules/history/history.dto';
import { HistoryController } from '../../src/modules/history/history.operations';
import { ObjectHistory, compareSnapshots } from '../../src/modules/history/history.service';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { stageAndPublish } from '../support/aggregation-fixture';

const query = (values: Partial<HistoryQuery>) => Object.assign(new HistoryQuery(), values);
test('history is administrator-only and comparisons distinguish missing, null and nested changes', () => {
  assert.deepEqual(Reflect.getMetadata('__guards__', HistoryController), [
    AuthGuard,
    TenantAdminGuard,
  ]);
  const changes = compareSnapshots(
    { attributes: { department: 'A', gone: null }, version: 1 },
    { attributes: { department: 'B', added: null }, version: 2 },
  );
  assert.deepEqual(
    changes.map((c) => c.field),
    ['attributes.added', 'attributes.department', 'attributes.gone'],
  );
  assert.equal(changes[0].beforePresent, false);
  assert.equal(changes[0].afterPresent, true);
  assert.equal(changes[2].afterPresent, false);
});

test(
  'PostgreSQL history: atomic revisions, relationships, redaction, isolation, pagination and unchanged imports',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const db = await new DataSource(databaseOptions()).initialize();
    const context = new TenantContext(db);
    const history = new ObjectHistory(context);
    try {
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        'History ' + randomUUID(),
      ]);
      const [foreign] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        'Foreign ' + randomUUID(),
      ]);
      const run = <T>(work: (m: any) => Promise<T>) =>
        context.run(tenant.id, 'history-test', work, 'test:administrator');
      const [identity] = (await run((m) =>
        m.query("INSERT INTO identities(tenant_id,display_name) VALUES($1,'Before') RETURNING *", [
          tenant.id,
        ]),
      )) as any[];
      const initial = await history.list(
        tenant.id,
        'test',
        query({ type: 'identities', objectId: identity.id }),
      );
      assert.equal(initial.items.length, 1);
      const first = initial.items[0];
      assert.equal(first.actor, 'test:administrator');
      await run((m) =>
        m.query(
          'UPDATE identities SET display_name=\'After\',attributes=\'{"department":"Finance"}\' WHERE id=$1',
          [identity.id],
        ),
      );
      const versions = await history.list(
        tenant.id,
        'test',
        query({ type: 'identities', objectId: identity.id, limit: 1 }),
      );
      assert.equal(versions.items.length, 1);
      assert.deepEqual(versions.items[0].changedFields, ['attributes', 'display_name']);
      assert.equal(versions.items[0].actorLabel, 'test:administrator');
      assert.ok(versions.nextCursor);
      const older = await history.list(
        tenant.id,
        'test',
        query({ type: 'identities', objectId: identity.id, before: versions.nextCursor }),
      );
      assert.equal(older.items[0].sequence, first.sequence);
      const change = await history.revision(tenant.id, 'test', versions.items[0].sequence);
      assert.equal(change.before.display_name, 'Before');
      assert.equal(change.snapshot.display_name, 'After');
      assert.equal(change.request_id, 'history-test');
      const state = await history.state(
        tenant.id,
        'test',
        query({
          type: 'identities',
          objectId: identity.id,
          at: new Date(first.recordedAt).toISOString(),
        }),
      );
      // JS timestamp precision may truncate PostgreSQL microseconds: select using the full DB value below.
      const [timestamp] = await admin.query(
        'SELECT occurred_at::text AS time FROM object_history WHERE tenant_id=$1 AND sequence=$2',
        [tenant.id, first.sequence],
      );
      const exact = await history.state(
        tenant.id,
        'test',
        query({ type: 'identities', objectId: identity.id, at: timestamp.time }),
      );
      assert.equal(exact.snapshot.display_name, 'Before');
      assert.ok(state.unknown || state.snapshot.display_name === 'Before');
      await assert.rejects(
        run(async (m) => {
          await m.query("UPDATE identities SET display_name='Rollback' WHERE id=$1", [identity.id]);
          throw new Error('rollback');
        }),
      );
      assert.equal(
        (
          await history.list(
            tenant.id,
            'test',
            query({ type: 'identities', objectId: identity.id }),
          )
        ).items.length,
        2,
      );
      await run((m) =>
        m.query('UPDATE identities SET display_name=display_name WHERE id=$1', [identity.id]),
      );
      assert.equal(
        (
          await history.list(
            tenant.id,
            'test',
            query({ type: 'identities', objectId: identity.id }),
          )
        ).items.length,
        2,
      );
      assert.equal(
        (
          await history.list(
            foreign.id,
            'test',
            query({ type: 'identities', objectId: identity.id }),
          )
        ).items.length,
        0,
      );
      await assert.rejects(history.revision(foreign.id, 'test', first.sequence), /not found/);
      await assert.rejects(
        run((m) => m.query('DELETE FROM object_history WHERE tenant_id=$1', [tenant.id])),
        /permission denied/,
      );
      await assert.rejects(
        run((m) => m.query('INSERT INTO audit_events(tenant_id) VALUES($1)', [tenant.id])),
        /permission denied/,
      );
      const [app] = (await run((m) =>
        m.query(
          "INSERT INTO applications(tenant_id,name,connector_type) VALUES($1,'CSV','csv') RETURNING id",
          [tenant.id],
        ),
      )) as any[];
      const service = new Applications(context, {} as any, {} as any, {} as any, {} as any);
      const config = (await run((m) =>
        m.findOneByOrFail(Application, { tenantId: tenant.id, id: app.id }),
      )) as Application;
      const snapshot: InventoryBatch = {
        accounts: [
          {
            externalId: 'a',
            username: 'alice',
            status: 'active',
            attributes: { department: 'Sales' },
          },
        ],
        authorizations: [{ externalId: 'g', name: 'Group', kind: 'group', attributes: {} }],
        memberships: [{ account: 'a', authorization: 'g' }],
      };
      const persist = (s: InventoryBatch) =>
        run((m) => stageAndPublish(m, tenant.id, app.id, config, s));
      await persist(snapshot);
      const [account] = (await run((m) =>
        m.find(Account, { where: { tenantId: tenant.id, applicationId: app.id } }),
      )) as Account[];
      const [edge] = (await run((m) =>
        m.find(AccountAuthorization, { where: { tenantId: tenant.id, accountId: account.id } }),
      )) as AccountAuthorization[];
      const historyCount = async () =>
        Number(
          (
            await admin.query(
              "SELECT count(*) FROM object_history WHERE tenant_id=$1 AND entity_type IN ('accounts','authorizations','account_authorizations')",
              [tenant.id],
            )
          )[0].count,
        );
      const count = await historyCount();
      await persist(snapshot);
      assert.equal(
        await historyCount(),
        count,
        'unchanged import must produce no business revisions',
      );
      const [same] = (await run((m) =>
        m.find(AccountAuthorization, { where: { tenantId: tenant.id, accountId: account.id } }),
      )) as AccountAuthorization[];
      const csv = await run((m) => exportInventoryPage(m, tenant.id, config, 'memberships'));
      assert.equal((csv as any).count, 1);
      const ordered = (await run((m) =>
        m
          .createQueryBuilder(AccountAuthorization, 'membership')
          .where('membership.tenantId=:tenant AND membership.accountId=:account', {
            tenant: tenant.id,
            account: account.id,
          })
          .orderBy(
            'account_last_observed(membership.tenant_id,membership.account_id,membership.observed_at)',
            'DESC',
          )
          .getMany(),
      )) as AccountAuthorization[];
      assert.equal(ordered.length, 1);
      assert.equal(same.id, edge.id);
      assert.equal(same.version, edge.version);
      const refreshed = (await run((m) =>
        m.findOneByOrFail(Account, { tenantId: tenant.id, id: account.id }),
      )) as Account;
      assert.equal(refreshed.version, account.version);
      assert.ok(
        new Date(refreshed.lastObservedAt!).getTime() >=
          new Date(account.lastObservedAt!).getTime(),
      );
      await run((m) =>
        m.query('UPDATE accounts SET identity_id=$2 WHERE id=$1', [account.id, identity.id]),
      );
      await persist({ ...snapshot, memberships: [] });
      const timeline = await history.list(
        tenant.id,
        'test',
        query({ type: 'identities', objectId: identity.id, related: 'true' }),
      );
      assert.ok(
        timeline.items.some(
          (e: any) => e.type === 'account_authorizations' && e.operation === 'DELETE',
        ),
      );
      const edgeHistory = await history.list(
        tenant.id,
        'test',
        query({ type: 'account_authorizations', objectId: edge.id }),
      );
      const removed = await history.revision(tenant.id, 'test', edgeHistory.items[0].sequence);
      assert.equal(removed.snapshot, null);
      assert.equal(removed.before.account_id, account.id);
      const [otherIdentity] = (await run((m) =>
        m.query("INSERT INTO identities(tenant_id,display_name) VALUES($1,'Other') RETURNING id", [
          tenant.id,
        ]),
      )) as any[];
      await run((m) =>
        m.query('UPDATE accounts SET identity_id=$2 WHERE id=$1', [account.id, otherIdentity.id]),
      );
      const oldTimeline = await history.list(
        tenant.id,
        'test',
        query({ type: 'identities', objectId: identity.id, related: 'true' }),
      );
      const newTimeline = await history.list(
        tenant.id,
        'test',
        query({ type: 'identities', objectId: otherIdentity.id, related: 'true' }),
      );
      assert.ok(oldTimeline.items.some((e: any) => e.objectId === account.id));
      assert.ok(newTimeline.items.some((e: any) => e.objectId === account.id));
      await run((m) =>
        m.query(
          "INSERT INTO application_secrets(tenant_id,application_id,ciphertext) VALUES($1,$2,'never-show-me')",
          [tenant.id, app.id],
        ),
      );
      await run((m) =>
        m.query(
          "UPDATE application_secrets SET ciphertext='rotated-secret' WHERE tenant_id=$1 AND application_id=$2",
          [tenant.id, app.id],
        ),
      );
      const secrets = await history.list(tenant.id, 'test', query({ type: 'application_secrets' }));
      assert.equal(secrets.items.length, 2);
      for (const s of secrets.items)
        assert.ok(
          !JSON.stringify(await history.revision(tenant.id, 'test', s.sequence)).includes(
            'ciphertext',
          ),
        );
      const [compat] = (await run((m) =>
        m.query(
          'SELECT before_data,after_data,actor FROM audit_events WHERE tenant_id=$1 AND sequence=$2',
          [tenant.id, versions.items[0].sequence],
        ),
      )) as any[];
      assert.equal(compat.before_data.display_name, 'Before');
      assert.equal(compat.after_data.display_name, 'After');
      await run((m) =>
        m.query('DELETE FROM application_secrets WHERE tenant_id=$1 AND application_id=$2', [
          tenant.id,
          app.id,
        ]),
      );
      const objects = await history.objects(
        tenant.id,
        'test',
        query({ type: 'application_secrets' }),
      );
      assert.equal(objects.items[0].deleted, true);
      await assert.rejects(
        history.revision(tenant.id, 'test', first.sequence, secrets.items[0].sequence),
        /same object/,
      );
      const beforeConcurrent = await history.list(
        tenant.id,
        'test',
        query({ type: 'identities', objectId: identity.id }),
      );
      await Promise.all(
        ['Concurrent A', 'Concurrent B'].map((name) =>
          run((m) =>
            m.query('UPDATE identities SET display_name=$2 WHERE tenant_id=$3 AND id=$1', [
              identity.id,
              name,
              tenant.id,
            ]),
          ),
        ),
      );
      const afterConcurrent = await history.list(
        tenant.id,
        'test',
        query({ type: 'identities', objectId: identity.id }),
      );
      assert.equal(afterConcurrent.items.length, beforeConcurrent.items.length + 2);
      assert.equal(afterConcurrent.items[0].previousSequence, afterConcurrent.items[1].sequence);
      assert.equal(afterConcurrent.items[1].previousSequence, beforeConcurrent.items[0].sequence);
      const uncovered = await admin.query(`SELECT c.relname FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'
      AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=c.oid AND attname='tenant_id')
      AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=c.oid AND attname='id')
      AND NOT EXISTS(SELECT 1 FROM history_types WHERE name=c.relname)
      AND c.relname<>'tagged_objects'`);
      // Lifecycle commands have their own append-only audit, not business-object revisions.
      // Keep this list exact so an unrelated new table still fails closed.
      assert.deepEqual(
        uncovered.map((row: { relname: string }) => row.relname).sort(),
        ['tenant_forks', 'tenant_lifecycle_events'],
        'New tenant objects must declare a history policy; lifecycle auditing is tested with forks',
      );
      for (const table of ['tenant_forks', 'tenant_lifecycle_events']) {
        const [policy] = await admin.query(
          `SELECT relrowsecurity,relforcerowsecurity,
          has_table_privilege('identitybox_app',oid,'INSERT,UPDATE,DELETE') AS writable
          FROM pg_class WHERE relname=$1 AND relnamespace='public'::regnamespace`,
          [table],
        );
        assert.equal(policy.relrowsecurity, true);
        assert.equal(policy.relforcerowsecurity, true);
        assert.equal(
          policy.writable,
          false,
          `${table} is writable only through lifecycle commands`,
        );
      }
      const types = await history.types(tenant.id, 'test');
      for (const type of [
        'applications',
        'identity_attribute_mappings',
        'identity_providers',
        'scheduled_tasks',
        'role_inclusions',
      ])
        assert.ok(
          types.some((t: any) => t.name === type),
          type,
        );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
