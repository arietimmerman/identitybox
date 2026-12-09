import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { AccessRequestConfiguration } from '../../src/modules/access-requests/access-request-configuration.service';
import { AccessRequestPolicy } from '../../src/modules/access-requests/access-request.entities';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import { parseExpression } from '../../src/modules/reporting/query';
import { TenantContext } from '../../src/platform/database/tenant-context';

test(
  'advanced recipient policies persist and enforce requester, target, tenant and self boundaries on lookup and submission',
  {
    skip: !process.env.TEST_DATABASE_URL || !process.env.TEST_ADMIN_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const db = await new DataSource(databaseOptions()).initialize();
    try {
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Advanced recipients ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Foreign recipients ${randomUUID()}`,
      ]);
      const createIdentity = async (name: string, t = tenant.id) =>
        (
          await admin.query(
            'INSERT INTO identities(tenant_id,display_name) VALUES($1,$2) RETURNING id',
            [t, name],
          )
        )[0];
      const requester = await createIdentity('Helpdesk');
      const candidate = await createIdentity('Contractor');
      const outsider = await createIdentity('Outsider');
      const foreign = await createIdentity('Contractor', other.id);
      const [user] = await admin.query(
        'INSERT INTO users(tenant_id,email,identity_id) VALUES($1,$2,$3) RETURNING id',
        [tenant.id, `${randomUUID()}@example.test`, requester.id],
      );
      const context = new TenantContext(db);
      const service = new AccessRequests(context, {} as any, {} as any);
      const rule = {
        type: 'filter' as const,
        requesterFilter: parseExpression('displayName = "Helpdesk"'),
        recipientFilter: parseExpression('displayName = "Contractor" AND accounts.none(true)'),
      };
      const saved = await new AccessRequestConfiguration(context).policySave(tenant.id, user.id, {
        allowSelf: false,
        delegation: [rule],
      });
      const stored = await context.run(
        tenant.id,
        'test-policy',
        (m) => m.findOneByOrFail(AccessRequestPolicy, { tenantId: tenant.id }),
        user.id,
      );
      assert.deepEqual(stored.delegation, [rule]);
      const page = await service.recipientOptions(tenant.id, user.id);
      assert.deepEqual(
        page.items.map((i) => i.id),
        [candidate.id],
      );
      assert.equal(
        (await service.recipientOption(tenant.id, user.id, candidate.id)).id,
        candidate.id,
      );
      await assert.rejects(
        service.recipientOption(tenant.id, user.id, outsider.id),
        /Eligible recipient not found/,
      );
      await assert.rejects(
        service.recipientOption(tenant.id, user.id, foreign.id),
        /Eligible recipient not found/,
      );
      // A forged cart cannot bypass recipient selection. Check before target/workflow lookup.
      const cart = (identityId: string) => ({
        identityIds: [identityId],
        targets: [{ targetType: 'role' as const, targetId: randomUUID() }],
      });
      await assert.rejects(
        service.submit(tenant.id, user.id, cart(outsider.id)),
        /cannot request access/,
      );
      await assert.rejects(
        service.submit(tenant.id, user.id, cart(requester.id)),
        /Self-service requests are disabled/,
      );
      // A permitted recipient passes the permission gate and reaches target validation.
      await assert.rejects(
        service.submit(tenant.id, user.id, cart(candidate.id)),
        /not requestable/,
      );
      await assert.rejects(
        service.submit(tenant.id, user.id, { ...cart(outsider.id), action: 'remove' }),
        /cannot request access/,
      );
      await assert.rejects(
        service.removalCatalog(tenant.id, user.id, outsider.id),
        /cannot request access changes/,
      );
      const removal = await service.removalCatalog(tenant.id, user.id, candidate.id);
      assert.ok(removal);
      await new AccessRequestConfiguration(context).policySave(tenant.id, user.id, {
        version: saved.version,
        allowSelf: false,
        delegation: [{ ...rule, requesterFilter: parseExpression('displayName = "Someone else"') }],
      });
      assert.equal((await service.recipientOptions(tenant.id, user.id)).total, 0);
      await assert.rejects(
        service.submit(tenant.id, user.id, cart(candidate.id)),
        /cannot request access/,
      );
      await assert.rejects(
        new AccessRequestConfiguration(context).policySave(tenant.id, user.id, {
          allowSelf: false,
          delegation: [
            {
              ...rule,
              recipientFilter: { kind: 'condition', field: 'missing', op: 'eq', value: 'x' },
            },
          ],
        }),
        /Unknown field/,
      );
      await new AccessRequestConfiguration(context).policySave(tenant.id, user.id, {
        allowSelf: true,
        delegation: [],
      });
      assert.deepEqual(
        (await service.recipientOptions(tenant.id, user.id)).items.map((i) => i.id),
        [requester.id],
      );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
