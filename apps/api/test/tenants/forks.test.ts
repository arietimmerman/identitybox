import { forkObjectId, forkNavigation } from '../../src/modules/tenants/fork-navigation';
import { requestAttribution } from '../../src/platform/database/request-attribution';
import { isUUID } from 'class-validator';
import { Logger } from '@nestjs/common';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { createTenant } from '../../src/modules/tenants/tenant-create';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { AuthService } from '../../src/modules/authentication/auth.service';
import { TenantForks } from '../../src/modules/tenants/tenant-forks.service';

test(
  'fork copies a demo independently with fresh sessions and inert inherited work',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL },
  async () => {
    Logger.overrideLogger(false);
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const db = await new DataSource(databaseOptions()).initialize();
    try {
      const context = new TenantContext(db);
      await context.onModuleInit();
      const forks = new TenantForks(db, context, new AuthService(context));
      const source = await createTenant(
        admin,
        `Fork source ${randomUUID()}`,
        `${randomUUID()}@example.test`,
        true,
      );
      const [owner] = await admin.query(
        'SELECT id FROM users WHERE tenant_id=$1 AND platform_is_admin(tenant_id,id)',
        [source.id],
      );
      const sourceToken = await context.run(source.id, undefined, (m) =>
        new AuthService(context).issue(m, source.id, owner.id, 'session'),
      );
      const key = randomUUID();
      const job = await forks.create(source.id, owner.id, 'Test fork', key);
      assert.equal((await forks.create(source.id, owner.id, 'Test fork', key)).id, job.id);
      await forks.drain();
      const [result] = await forks.list(source.id, owner.id, 0);
      assert.equal(result.status, 'ready', JSON.stringify(result));
      const events = await admin.query(
        'SELECT tenant_id,actor,action FROM tenant_lifecycle_events WHERE tenant_id IN ($1,$2)',
        [source.id, result.tenantId],
      );
      assert.ok(
        events.some(
          (event: any) =>
            event.tenant_id === source.id &&
            event.actor === owner.id &&
            event.action === 'fork.requested',
        ),
      );
      assert.ok(
        events.some(
          (event: any) => event.tenant_id === result.tenantId && event.action === 'fork.completed',
        ),
      );
      const visibleEvents = await context.run(source.id, owner.id, (m) =>
        m.query('SELECT tenant_id FROM tenant_lifecycle_events'),
      );
      assert.ok(visibleEvents.length > 0);
      assert.ok(visibleEvents.every((event: any) => event.tenant_id === source.id));
      const [counts] = await admin.query(
        'SELECT (SELECT count(*) FROM identities WHERE tenant_id=$1) AS source,(SELECT count(*) FROM identities WHERE tenant_id=$2) AS fork',
        [source.id, result.tenantId],
      );
      assert.equal(counts.source, counts.fork);
      assert.equal(
        (await admin.query('SELECT hash FROM auth_tokens WHERE tenant_id=$1', [result.tenantId]))
          .length,
        0,
      );
      await assert.rejects(() =>
        new AuthService(context).validateSession(result.tenantId, 'Bearer ' + sourceToken),
      );
      const [originalIdentity] = await admin.query(
        'SELECT id,display_name FROM identities WHERE tenant_id=$1 ORDER BY id LIMIT 1',
        [source.id],
      );
      const mapped = forkObjectId(result.tenantId, originalIdentity.id);
      assert.equal(
        (
          await admin.query('SELECT display_name FROM identities WHERE tenant_id=$1 AND id=$2', [
            result.tenantId,
            mapped,
          ])
        )[0].display_name,
        originalIdentity.display_name,
      );
      assert.equal(
        forkNavigation(result.tenantId, '#accounts?identityId=' + originalIdentity.id),
        '#accounts?identityId=' + mapped,
      );
      const copiedIdentities = await admin.query(
        'SELECT id FROM identities WHERE tenant_id=$1 LIMIT 20',
        [result.tenantId],
      );
      assert.ok(copiedIdentities.every((i: { id: string }) => isUUID(i.id)));
      const [inherited] = await admin.query(
        'SELECT id FROM provisioning_operations WHERE tenant_id=$1 LIMIT 1',
        [result.tenantId],
      );
      if (inherited)
        await assert.rejects(
          () =>
            context.run(result.tenantId, undefined, (m) =>
              m.query("UPDATE provisioning_operations SET status='queued' WHERE id=$1", [
                inherited.id,
              ]),
            ),
          /Inherited fork evidence/,
        );
      const [pending] = await admin.query(
        "SELECT count(*) FROM provisioning_operations WHERE tenant_id=$1 AND status IN ('queued','running')",
        [result.tenantId],
      );
      assert.equal(pending.count, '0');
      const [enabled] = await admin.query(
        'SELECT count(*) FROM users WHERE tenant_id=$1 AND enabled',
        [result.tenantId],
      );
      assert.equal(enabled.count, '1');
      const opened = await forks.open(source.id, owner.id, job.id);
      assert.ok(opened.token);
      assert.equal(opened.tenantId, result.tenantId);
      const [collision] = await admin.query(
        'SELECT count(*) FROM identities a JOIN identities b ON a.id=b.id WHERE a.tenant_id=$1 AND b.tenant_id=$2',
        [source.id, result.tenantId],
      );
      assert.equal(collision.count, '0');
      const [forkOwner] = await admin.query('SELECT id FROM users WHERE tenant_id=$1 AND enabled', [
        result.tenantId,
      ]);
      const [blockedLogin] = await admin.query(
        'SELECT id,identity_id FROM users WHERE tenant_id=$1 AND id<>$2 LIMIT 1',
        [result.tenantId, forkOwner.id],
      );
      await context.run(result.tenantId, undefined, (m) =>
        m.query('UPDATE users SET enabled=true WHERE tenant_id=$1 AND id=$2', [
          result.tenantId,
          blockedLogin.id,
        ]),
      );
      assert.equal(
        (
          await admin.query('SELECT platform_user_enabled($1,$2) AS allowed', [
            result.tenantId,
            blockedLogin.id,
          ])
        )[0].allowed,
        false,
      );
      await forks.grantAccess(result.tenantId, forkOwner.id, blockedLogin.identity_id);
      assert.equal(
        (
          await admin.query('SELECT platform_user_enabled($1,$2) AS allowed', [
            result.tenantId,
            blockedLogin.id,
          ])
        )[0].allowed,
        true,
      );
      await forks.mode(result.tenantId, forkOwner.id, 'production');
      const [promoted] = await admin.query('SELECT mode,promoted_at FROM tenants WHERE id=$1', [
        result.tenantId,
      ]);
      assert.equal(promoted.mode, 'production');
      assert.ok(promoted.promoted_at);
      assert.equal((await forks.capabilities(result.tenantId, forkOwner.id)).canPublishDemo, false);
      await assert.rejects(
        () => forks.mode(result.tenantId, forkOwner.id, 'demo'),
        /first system user/,
      );
      const capability = await forks.capabilities(source.id, owner.id);
      if (capability.canPublishDemo) {
        await forks.mode(source.id, owner.id, 'demo');
      } else {
        await assert.rejects(() => forks.mode(source.id, owner.id, 'demo'), /first system user/);
        await admin.transaction(async (m) => {
          await m.query("SELECT set_config('app.tenant_id',$1,true)", [source.id]);
          await m.query("SELECT change_tenant_mode_internal($1,$2,'demo')", [source.id, owner.id]);
        });
      }
      await assert.rejects(
        () =>
          requestAttribution.run(
            {
              tenantId: source.id,
              userId: '00000000-0000-0000-0000-000000000000',
              anonymousDemo: true,
            },
            () =>
              context.run(source.id, undefined, (m) =>
                m.query("UPDATE identities SET display_name='forbidden' WHERE tenant_id=$1", [
                  source.id,
                ]),
              ),
          ),
        /read-only/,
      );
      const { createApp } = await import('../../src/main');
      const app = await createApp();
      await app.listen(0, '127.0.0.1');
      try {
        const base = await app.getUrl();
        const headers = { 'X-Tenant-Id': source.id, 'Content-Type': 'application/json' };
        const session = await fetch(base + '/auth/session', { headers });
        assert.equal(session.status, 200);
        assert.equal(((await session.json()) as any).anonymousDemo, true);
        const directory = await fetch(base + '/api/v1/identities', { headers });
        assert.equal(directory.status, 200, await directory.text());
        const forbidden = await fetch(base + '/api/v1/tenant/forks', {
          method: 'POST',
          headers,
          body: JSON.stringify({ name: 'Forbidden', idempotencyKey: randomUUID() }),
        });
        assert.equal(forbidden.status, 403);
        const privateRead = await fetch(base + '/api/v1/identities', {
          headers: { ...headers, 'X-Tenant-Id': result.tenantId },
        });
        assert.equal(privateRead.status, 401);
      } finally {
        await app.close();
      }
      const token = randomBytes(32).toString('base64url'),
        hash = createHash('sha256').update(token).digest('hex');
      const [manager] = await admin.query(
        'INSERT INTO tenant_managers(email) VALUES($1) RETURNING id',
        [`${randomUUID()}@example.test`],
      );
      await admin.query(
        "INSERT INTO manager_tokens(hash,manager_id,kind,expires_at) VALUES($1,$2,'session',now()+interval '1 hour')",
        [hash, manager.id],
      );
      await db.query('SELECT request_demo_fork($1,$2,$3,$4)', [
        source.id,
        hash,
        'Visitor copy',
        randomUUID(),
      ]);
      await forks.drain();
      const [visitor] = await db.query('SELECT * FROM manager_forks($1)', [hash]);
      assert.equal(visitor.status, 'ready', JSON.stringify(visitor));
      const [access] = await admin.query(
        'SELECT platform_is_admin(tenant_id,user_id) AS admin FROM managed_tenants WHERE tenant_id=$1 AND manager_id=$2',
        [visitor.tenant_id, manager.id],
      );
      assert.equal(access.admin, true);
      await forks.delete(result.tenantId, forkOwner.id, 'Test fork');
      await assert.rejects(() => forks.open(source.id, owner.id, job.id));
      await forks.purge();
      assert.equal(
        (await admin.query('SELECT id FROM tenants WHERE id=$1', [result.tenantId])).length,
        0,
      );
      assert.equal(
        (await admin.query('SELECT id FROM tenants WHERE id=$1', [source.id])).length,
        1,
      );
      assert.equal(
        (await admin.query('SELECT id FROM tenants WHERE id=$1', [visitor.tenant_id])).length,
        1,
      );
      await admin.query('ALTER TABLE identities ADD COLUMN fork_policy_test text');
      try {
        await assert.rejects(
          () => forks.create(source.id, owner.id, 'Unreviewed schema', randomUUID()),
          /schema requires migration review/,
        );
      } finally {
        await admin.query('ALTER TABLE identities DROP COLUMN fork_policy_test');
      }
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
