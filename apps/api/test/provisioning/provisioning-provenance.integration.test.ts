import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { DataSource } from 'typeorm';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import { ProvisioningOperation } from '../../src/modules/provisioning/provisioning-operation.entity';
import { Identity } from '../../src/modules/identities/identity.entity';
import { Application } from '../../src/modules/applications/application.entity';

test(
  'provenance survives retries, failed transactions and tenant isolation; origins cannot be rewritten',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize();
    const db = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Provenance ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Other ${randomUUID()}`,
      ]);
      const context = new TenantContext(db);
      const service = new Provisioning(context, {} as any, db);
      const run = <T>(work: (m: any) => Promise<T>) =>
        context.run(tenant.id, 'origin-correlation', work, 'original-actor');
      const { app, identity } = await run(async (m) => ({
        app: await m.save(
          Application,
          m.create(Application, {
            tenantId: tenant.id,
            name: 'Target',
            status: 'active',
            connectorType: 'scim',
            provisioningPolicy: {
              defaultAccountType: 'user',
              accountPolicies: [{ accountType: 'user', enabled: true }],
              lifecyclePolicies: [],
              attributeSyncPolicies: [],
            },
          }),
        ),
        identity: await m.save(
          Identity,
          m.create(Identity, { tenantId: tenant.id, displayName: 'Subject', kind: 'human' }),
        ),
      }));
      const operation = (await run((m) =>
        service.queueIn(m, tenant.id, app, identity, {
          type: 'attribute_sync',
          sourceId: identity.id,
          reason: 'Refreshed identity attributes',
          sourceVersion: identity.version,
        }),
      ))!;
      assert.equal(operation.origin.actor, 'original-actor');
      assert.equal(operation.origin.correlationId, 'origin-correlation');
      await assert.rejects(
        run((m) =>
          m.query(
            'UPDATE provisioning_operations SET origin=origin || $3::jsonb WHERE tenant_id=$1 AND id=$2',
            [tenant.id, operation.id, JSON.stringify({ reason: 'Changed reason' })],
          ),
        ),
        /immutable/,
      );
      await assert.rejects(
        run((m) =>
          m.query(
            "UPDATE provisioning_operations SET action='delete' WHERE tenant_id=$1 AND id=$2",
            [tenant.id, operation.id],
          ),
        ),
        /immutable/,
      );
      await assert.rejects(
        run((m) =>
          m.save(
            ProvisioningOperation,
            m.create(ProvisioningOperation, {
              tenantId: tenant.id,
              applicationId: app.id,
              identityId: identity.id,
              action: 'reconcile',
              payload: {},
            }),
          ),
        ),
        /origin|not-null/,
      );
      await run((m) =>
        m.update(
          ProvisioningOperation,
          { tenantId: tenant.id, id: operation.id },
          { status: 'failed' },
        ),
      );
      const retried = await service.retry(tenant.id, 'retry-actor', operation.id, app.id);
      assert.deepEqual(retried.origin, operation.origin);
      // Connector intent is committed independently, even if local result persistence fails.
      await assert.rejects(
        run(async () => {
          await (service as any).recordConnectorAction(
            tenant.id,
            operation,
            'assign',
            randomUUID(),
            randomUUID(),
          );
          throw new Error('result persistence failed');
        }),
        /result persistence failed/,
      );
      const history = await run<any[]>((m) =>
        m.query(
          "SELECT actor,after_data FROM audit_events WHERE tenant_id=$1 AND entity_type='provisioning_operations' AND entity_id=$2 ORDER BY sequence",
          [tenant.id, operation.id],
        ),
      );
      assert.ok(history.some((e: any) => e.actor === 'retry-actor'));
      assert.ok(
        history.some((e: any) => e.after_data.payload.lastConnectorAction?.action === 'assign'),
      );
      assert.ok(history.every((e: any) => e.after_data.origin.sourceId === identity.id));
      assert.equal(
        await context.run(
          other.id,
          randomUUID(),
          (m) => m.countBy(ProvisioningOperation, { id: operation.id }),
          'other-actor',
        ),
        0,
      );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
