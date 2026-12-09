import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { platformAccountSchema } from '../../src/contracts/platform-account-schema';
import { validateAccountSchema } from '../../src/modules/applications/account-schema';
import {
  createConnector,
  validateConfig,
} from '../../src/modules/applications/connectors/connectors.registry';
import { AuthService } from '../../src/modules/authentication/auth.service';
import { Identity } from '../../src/modules/identities/identity.entity';
import { InternalAccessController } from '../../src/modules/internal-access/internal-access.operations';
import { InternalAccess } from '../../src/modules/internal-access/internal-access.service';
import {
  desiredAuthorizations,
  executeRequestFulfillment,
  verifyRequestFulfillment,
} from '../../src/modules/provisioning/access-fulfillment';
import { ProvisioningOperation } from '../../src/modules/provisioning/provisioning-operation.entity';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import { createTenant } from '../../src/modules/tenants/tenant-create';
import { Workgroups } from '../../src/modules/workgroups/workgroups.service';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { TransformService } from '../../src/platform/transforms/service';
import { collectInventory } from '../support/collect-inventory';

test('platform connector is local, typed, credential-free and rejects configurable executable behavior', async () => {
  validateAccountSchema(platformAccountSchema);
  const connector = createConnector(
    'platform',
    {},
    { tenant: randomUUID(), actor: 'test', secret: '' },
  );
  assert.equal(connector.requiresCredential, false);
  assert.equal(connector.provisioningMode, 'remote');
  assert.equal(connector.canReadMembership, true);
  assert.deepEqual(connector.definition.parent, { id: 'basic', version: 1 });
  assert.equal(connector.supports('assign'), true);
  assert.equal(connector.supports('assign', 'service'), false);
  assert.equal(connector.supports('assign', 'user', 'custom'), false);
  assert.throws(() => validateConfig('platform', { baseUrl: 'https://example.test' }));
  await assert.rejects(() => collectInventory(connector), /tenant database context/);
});

test(
  'platform migration, role provisioning, scoped authorization, verification, isolation and last administrator',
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
    const source = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations({ transaction: 'all' });
      // Initialize the supported platform model and grant access through business roles.
      const tenant = await admin.transaction(async (m) => {
        const [t] = await m.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
          `Platform fresh ${randomUUID()}`,
        ]);
        await m.query("SELECT set_config('app.tenant_id',$1,true)", [t.id]);
        const [owner] = await m.query(
          'INSERT INTO users(tenant_id,email) VALUES($1,$2) RETURNING *',
          [t.id, `owner-${randomUUID()}@example.test`],
        );
        const [reader] = await m.query(
          'INSERT INTO users(tenant_id,email) VALUES($1,$2) RETURNING *',
          [t.id, `reader-${randomUUID()}@example.test`],
        );
        const [previousIdentity] = await m.query(
          "INSERT INTO identities(tenant_id,display_name,email) VALUES($1,'Existing governed reader',$2) RETURNING id",
          [t.id, reader.email],
        );
        await m.query('UPDATE users SET identity_id=$2 WHERE id=$1', [
          reader.id,
          previousIdentity.id,
        ]);
        const [previousWorkgroup] = await m.query(
          "INSERT INTO workgroups(tenant_id,name) VALUES($1,'Existing workgroup') RETURNING id",
          [t.id],
        );
        const [app] = await m.query('SELECT initialize_platform_application($1,$2) AS id', [
          t.id,
          owner.id,
        ]);
        const [role] = await m.query(
          "INSERT INTO roles(tenant_id,name) VALUES($1,'Reader') RETURNING id",
          [t.id],
        );
        const [permission] = await m.query(
          "SELECT id FROM platform_permissions WHERE tenant_id=$1 AND capability='applications.read'",
          [t.id],
        );
        await m.query(
          'INSERT INTO role_authorizations(tenant_id,role_id,authorization_id) VALUES($1,$2,$3)',
          [t.id, role.id, permission.id],
        );
        await m.query(
          "INSERT INTO role_assignments(tenant_id,identity_id,role_id,source) VALUES($1,$2,$3,'manual')",
          [t.id, previousIdentity.id, role.id],
        );
        await m.query(
          'INSERT INTO platform_memberships(tenant_id,user_id,permission_id) VALUES($1,$2,$3)',
          [t.id, reader.id, permission.id],
        );
        return {
          id: t.id,
          owner,
          reader,
          role,
          previousIdentity,
          previousWorkgroup,
          appId: app.id,
        };
      });
      const other = await createTenant(
        admin,
        `Platform other ${randomUUID()}`,
        `other-${randomUUID()}@example.test`,
      );
      const context = new TenantContext(source);
      const run = <T>(work: Parameters<TenantContext['run']>[2]) =>
        context.run(tenant.id, randomUUID(), work, tenant.owner.id) as Promise<T>;
      validateAccountSchema(platformAccountSchema);
      const connector = createConnector(
        'platform',
        {},
        {
          tenant: tenant.id,
          actor: tenant.owner.id,
          secret: '',
          database: (work) => context.run(tenant.id, randomUUID(), work, tenant.owner.id),
        },
      );
      const auth = new AuthService(context);
      const access = new InternalAccess(context);
      const controller = new InternalAccessController(access);
      const provisioner = new Provisioning(context, {} as TransformService, source);
      const [owner] = await admin.query('SELECT * FROM users WHERE id=$1', [tenant.owner.id]);
      const [reader] = await admin.query('SELECT * FROM users WHERE id=$1', [tenant.reader.id]);
      assert.ok(owner.identity_id);
      assert.ok(reader.identity_id);
      assert.equal(reader.identity_id, tenant.previousIdentity.id);
      assert.equal(((await access.read(tenant.id, reader.id, 'applications')) as any).total, 1);
      const snapshot = await collectInventory(connector);
      assert.equal(snapshot.accounts.length, 2);
      assert.ok(
        snapshot.accounts.every((account) => account.attributes.platformEmail === account.username),
      );
      await run(async (m) => {
        const [app] = await m.query(
          'SELECT account_schema FROM applications WHERE tenant_id=$1 AND id=$2',
          [tenant.id, tenant.appId],
        );
        assert.deepEqual(app.account_schema, platformAccountSchema);
        const custom = {
          path: ['attributes', 'custom'],
          label: 'Custom field',
          dataType: 'string',
          multiValued: false,
        };
        const [updated] = await m.query(
          'UPDATE applications SET account_schema=$3::jsonb WHERE tenant_id=$1 AND id=$2 RETURNING account_schema',
          [
            tenant.id,
            tenant.appId,
            JSON.stringify([{ accountType: 'user', attributes: [custom] }]),
          ],
        );
        assert.deepEqual(updated[0].account_schema[0].attributes, [
          custom,
          ...platformAccountSchema[0].attributes,
        ]);
      });
      assert.equal(snapshot.authorizations.length, 7);
      assert.equal(snapshot.memberships.length, 4);
      const migrated = await run<any[]>((m) =>
        desiredAuthorizations(m, tenant.id, reader.identity_id, tenant.appId),
      );
      assert.equal(migrated.length, 2);
      await run((m) =>
        m.query('SELECT platform_is_admin($1,$2) AS admin', [tenant.id, owner.id]),
      ).then((r: any) => assert.equal(r[0].admin, true));
      assert.equal(
        (
          await context.run(other.id, randomUUID(), (m) =>
            m.query('SELECT * FROM platform_memberships WHERE tenant_id=$1', [tenant.id]),
          )
        ).length,
        0,
      );
      await assert.rejects(
        () =>
          connector.provision({
            action: 'unassign',
            externalId: owner.id,
            attributes: {},
            entitlementId: 'platform.admin',
          }),
        /active platform administrator/,
      );
      await assert.rejects(
        () => connector.provision({ action: 'disable', externalId: owner.id, attributes: {} }),
        /active platform administrator/,
      );
      await assert.rejects(
        () =>
          run((m) =>
            m.query("UPDATE identities SET status='inactive' WHERE tenant_id=$1 AND id=$2", [
              tenant.id,
              owner.identity_id,
            ]),
          ),
        /active platform administrator/,
      );
      await assert.rejects(
        () =>
          run((m) =>
            m.query('DELETE FROM applications WHERE tenant_id=$1 AND id=$2', [
              tenant.id,
              tenant.appId,
            ]),
          ),
        /cannot be removed/,
      );
      const workgroups = new Workgroups(context);
      const disposableGroup = await workgroups.save(tenant.id, owner.id, {
        name: 'Retired workgroup',
      });
      await run((m) =>
        m.query('DELETE FROM workgroups WHERE tenant_id=$1 AND id=$2', [
          tenant.id,
          disposableGroup.id,
        ]),
      );
      const [retired] = await run<any[]>((m) =>
        m.query('SELECT status FROM authorizations WHERE tenant_id=$1 AND external_id=$2', [
          tenant.id,
          'workgroup:' + disposableGroup.id,
        ]),
      );
      assert.equal(retired.status, 'archived');

      const workgroup = await workgroups.save(tenant.id, owner.id, {
        name: 'Access approvers',
        addIdentityIds: [reader.identity_id],
      });
      const [workgroupEntitlement] = await run<any[]>((m) =>
        m.query(
          'SELECT a.* FROM authorizations a JOIN platform_workgroup_entitlements w ON w.tenant_id=a.tenant_id AND w.authorization_id=a.id WHERE w.tenant_id=$1 AND w.workgroup_id=$2',
          [tenant.id, workgroup.id],
        ),
      );
      assert.equal(workgroupEntitlement.name, 'Workgroup: Access approvers');
      assert.equal(workgroupEntitlement.kind, 'group');
      assert.equal(
        await connector.readMembership(reader.id, workgroupEntitlement.external_id),
        true,
      );
      const groupSnapshot = await collectInventory(connector);
      assert.equal(
        groupSnapshot.authorizations.find((a) => a.externalId === workgroupEntitlement.external_id)
          ?.attributes.workgroupId,
        workgroup.id,
      );

      assert.ok(
        groupSnapshot.authorizations.some((a) => a.externalId === workgroupEntitlement.external_id),
      );
      assert.ok(
        groupSnapshot.memberships.some(
          (m) => m.account === reader.id && m.authorization === workgroupEntitlement.external_id,
        ),
      );
      const renamed = await workgroups.save(
        tenant.id,
        owner.id,
        {
          name: 'Governance approvers',
          version: workgroup.version,
        },
        workgroup.id,
      );
      const [renamedEntitlement] = await run<any[]>((m) =>
        m.query('SELECT id,name FROM authorizations WHERE tenant_id=$1 AND id=$2', [
          tenant.id,
          workgroupEntitlement.id,
        ]),
      );
      assert.equal(renamedEntitlement.id, workgroupEntitlement.id);
      assert.equal(renamedEntitlement.name, 'Workgroup: Governance approvers');
      await assert.rejects(
        () =>
          context.run(other.id, randomUUID(), async (m) => {
            const foreignConnector = createConnector(
              'platform',
              {},
              {
                tenant: other.id,
                actor: 'test',
                secret: '',
                database: (work) => work(m),
              },
            );
            const [otherUser] = await m.query('SELECT id FROM users WHERE tenant_id=$1', [
              other.id,
            ]);
            await foreignConnector.provision({
              action: 'assign',
              externalId: otherUser.id,
              attributes: {},
              entitlementId: workgroupEntitlement.external_id,
            });
          }),
        /workgroup entitlement not found/,
      );
      assert.equal(
        (
          await context.run(other.id, randomUUID(), (m) =>
            m.query('SELECT * FROM platform_entitlement_memberships($1)', [tenant.id]),
          )
        ).length,
        0,
      );
      // A normal role supplies platform access. The existing worker creates and links the login account.
      const person = await run<Identity>((m) =>
        m.save(
          Identity,
          m.create(Identity, {
            tenantId: tenant.id,
            displayName: 'New governed login',
            email: `new-${randomUUID()}@example.test`,
          }),
        ),
      );
      const permission = await controller.permission(tenant.id, { userId: owner.id } as any, {
        name: 'Read this platform application',
        resource: 'applications',
        scope: 'object',
        objectId: tenant.appId,
      });
      await run(async (m) => {
        const [role] = await m.query(
          "INSERT INTO roles(tenant_id,name) VALUES($1,'Platform support') RETURNING id",
          [tenant.id],
        );
        await m.query(
          'INSERT INTO role_authorizations(tenant_id,role_id,authorization_id) VALUES($1,$2,$3)',
          [tenant.id, role.id, permission.id],
        );
        await m.query(
          'INSERT INTO role_authorizations(tenant_id,role_id,authorization_id) VALUES($1,$2,$3)',
          [tenant.id, role.id, workgroupEntitlement.id],
        );
        await m.query(
          "INSERT INTO role_assignments(tenant_id,identity_id,role_id,source) VALUES($1,$2,$3,'manual')",
          [tenant.id, person.id, role.id],
        );
      });
      const operation = await provisioner.queue(tenant.id, owner.id, person.id, tenant.appId);
      assert.ok(operation);
      await provisioner.processTenant(tenant.id);
      const [newUser] = await admin.query(
        'SELECT * FROM users WHERE tenant_id=$1 AND identity_id=$2',
        [tenant.id, person.id],
      );
      assert.ok(newUser);
      assert.equal(
        await connector.readMembership(newUser.id, workgroupEntitlement.external_id),
        true,
      );
      const [observedWorkgroup] = await run<any[]>((m) =>
        m.query(
          'SELECT 1 FROM account_authorizations aa JOIN accounts a ON a.tenant_id=aa.tenant_id AND a.id=aa.account_id WHERE aa.tenant_id=$1 AND a.identity_id=$2 AND aa.authorization_id=$3',
          [tenant.id, person.id, workgroupEntitlement.id],
        ),
      );
      assert.ok(observedWorkgroup);
      await assert.rejects(
        () =>
          workgroups.save(
            tenant.id,
            owner.id,
            { name: renamed.name, version: renamed.version },
            workgroup.id,
          ),
        /changed/,
      );
      // Repair an out-of-band removal rather than trusting the write journal.
      await run((m) =>
        m.query(
          'DELETE FROM workgroup_members WHERE tenant_id=$1 AND workgroup_id=$2 AND identity_id=$3',
          [tenant.id, workgroup.id, person.id],
        ),
      );
      await provisioner.queue(tenant.id, owner.id, person.id, tenant.appId);
      await provisioner.processTenant(tenant.id);
      assert.equal(
        await connector.readMembership(newUser.id, workgroupEntitlement.external_id),
        true,
      );

      assert.equal(await connector.readMembership(newUser.id, permission.external_id), true);
      const [executed] = await admin.query(
        'SELECT status,error FROM provisioning_operations WHERE id=$1',
        [operation!.id],
      );
      assert.equal(executed.status, 'succeeded', executed.error);
      assert.equal(((await access.read(tenant.id, newUser.id, 'applications')) as any).total, 1);
      // Request/certification fulfillment uses live membership read-back without any credential.
      await run(async (m) => {
        const saved = await m.save(
          ProvisioningOperation,
          m.create(ProvisioningOperation, {
            tenantId: tenant.id,
            applicationId: tenant.appId,
            identityId: person.id,
            action: 'reconcile',
            origin: { type: 'manual', sourceId: person.id, reason: 'Verify platform fulfillment' },
            fulfillment: 'pending',
            payload: {
              authorizationIds: [permission.id, workgroupEntitlement.id],
              requestAction: 'grant',
            },
          }),
        );
        const op = await m.findOneByOrFail(ProvisioningOperation, {
          tenantId: tenant.id,
          id: saved.id,
        });
        await executeRequestFulfillment(m, tenant.id, op, async (account) => {
          assert.ok(account);
          assert.equal(account.externalId, newUser.id);
        });
        await verifyRequestFulfillment(m, tenant.id, op);
        assert.equal(op.fulfillment, 'verified');
      });
      // Removing the role entitlement revokes actual membership and observed inventory.
      await run((m) =>
        m.query('DELETE FROM role_authorizations WHERE tenant_id=$1 AND authorization_id=$2', [
          tenant.id,
          workgroupEntitlement.id,
        ]),
      );
      await provisioner.queue(tenant.id, owner.id, person.id, tenant.appId);
      await provisioner.processTenant(tenant.id);
      assert.equal(
        await connector.readMembership(newUser.id, workgroupEntitlement.external_id),
        false,
      );
      const [directAssignment] = await run<any[]>((m) =>
        m.query(
          "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source) VALUES($1,$2,$3,'manual') RETURNING id",
          [tenant.id, person.id, workgroupEntitlement.id],
        ),
      );
      await provisioner.queue(tenant.id, owner.id, person.id, tenant.appId);
      await provisioner.processTenant(tenant.id);
      assert.equal(
        await connector.readMembership(newUser.id, workgroupEntitlement.external_id),
        true,
      );
      await run((m) =>
        m.query(
          "UPDATE authorization_assignments SET status='revoked' WHERE tenant_id=$1 AND id=$2",
          [tenant.id, directAssignment.id],
        ),
      );
      await provisioner.queue(tenant.id, owner.id, person.id, tenant.appId);
      await provisioner.processTenant(tenant.id);
      assert.equal(
        await connector.readMembership(newUser.id, workgroupEntitlement.external_id),
        false,
      );
      // Direct connector writes are idempotent and do not create platform permission grants.
      for (let i = 0; i < 2; i++)
        await connector.provision({
          action: 'assign',
          externalId: newUser.id,
          attributes: {},
          entitlementId: workgroupEntitlement.external_id,
        });
      assert.equal(
        await connector.readMembership(newUser.id, workgroupEntitlement.external_id),
        true,
      );
      for (let i = 0; i < 2; i++)
        await connector.provision({
          action: 'unassign',
          externalId: newUser.id,
          attributes: {},
          entitlementId: workgroupEntitlement.external_id,
        });
      assert.equal(
        await connector.readMembership(newUser.id, workgroupEntitlement.external_id),
        false,
      );
      const token = await run<string>((m) => auth.issue(m, tenant.id, newUser.id, 'session'));
      assert.equal(await auth.validate(tenant.id, `Bearer ${token}`), newUser.id);
      await connector.provision({ action: 'disable', externalId: newUser.id, attributes: {} });
      await assert.rejects(() => auth.validate(tenant.id, `Bearer ${token}`));
      await assert.rejects(() => run((m) => auth.issue(m, tenant.id, newUser.id, 'session')));
      await connector.provision({ action: 'enable', externalId: newUser.id, attributes: {} });
      const identityToken = await run<string>((m) =>
        auth.issue(m, tenant.id, newUser.id, 'session'),
      );
      await run((m) =>
        m.query("UPDATE identities SET status='inactive' WHERE tenant_id=$1 AND id=$2", [
          tenant.id,
          person.id,
        ]),
      );
      await assert.rejects(() => auth.validate(tenant.id, `Bearer ${identityToken}`));
      await run((m) =>
        m.query("UPDATE identities SET status='active' WHERE tenant_id=$1 AND id=$2", [
          tenant.id,
          person.id,
        ]),
      );
      await assert.rejects(() => auth.validate(tenant.id, `Bearer ${identityToken}`));

      await connector.provision({
        action: 'unassign',
        externalId: newUser.id,
        attributes: {},
        entitlementId: permission.external_id,
      });
      assert.equal(((await access.read(tenant.id, newUser.id, 'applications')) as any).total, 0);
      // No account is created merely because an identity is refreshed.
      const unassigned = await run<Identity>((m) =>
        m.save(
          Identity,
          m.create(Identity, {
            tenantId: tenant.id,
            displayName: 'No login',
            email: `none-${randomUUID()}@example.test`,
          }),
        ),
      );
      await provisioner.queue(tenant.id, owner.id, unassigned.id, tenant.appId);
      await provisioner.processTenant(tenant.id);
      assert.equal(
        (
          await admin.query('SELECT id FROM users WHERE tenant_id=$1 AND identity_id=$2', [
            tenant.id,
            unassigned.id,
          ])
        ).length,
        0,
      );
      // A workgroup-only assignment creates membership without granting platform login.
      await run((m) =>
        m.query(
          "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source) VALUES($1,$2,$3,'manual')",
          [tenant.id, unassigned.id, workgroupEntitlement.id],
        ),
      );
      await provisioner.queue(tenant.id, owner.id, unassigned.id, tenant.appId);
      await provisioner.processTenant(tenant.id);
      const [workgroupOnlyUser] = await run<any[]>((m) =>
        m.query('SELECT id FROM users WHERE tenant_id=$1 AND identity_id=$2', [
          tenant.id,
          unassigned.id,
        ]),
      );
      assert.ok(workgroupOnlyUser);
      assert.equal(
        await connector.readMembership(workgroupOnlyUser.id, workgroupEntitlement.external_id),
        true,
      );
      await assert.rejects(() =>
        run((m) => auth.issue(m, tenant.id, workgroupOnlyUser.id, 'session')),
      );
      // The login entitlement grants self-service alone and its removal revokes an existing session.
      const [login] = await run<any[]>((m) =>
        m.query(
          "SELECT a.id FROM authorizations a WHERE tenant_id=$1 AND application_id=$2 AND external_id='platform.login'",
          [tenant.id, tenant.appId],
        ),
      );
      const [loginAssignment] = await run<any[]>((m) =>
        m.query(
          "INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source) VALUES($1,$2,$3,'manual') RETURNING id",
          [tenant.id, unassigned.id, login.id],
        ),
      );
      await provisioner.queue(tenant.id, owner.id, unassigned.id, tenant.appId);
      await provisioner.processTenant(tenant.id);
      const [selfService] = await run<any[]>((m) =>
        m.query('SELECT id FROM users WHERE tenant_id=$1 AND identity_id=$2', [
          tenant.id,
          unassigned.id,
        ]),
      );
      const selfToken = await run<string>((m) =>
        auth.issue(m, tenant.id, selfService.id, 'session'),
      );
      assert.equal(
        ((await access.read(tenant.id, selfService.id, 'applications')) as any).total,
        0,
      );
      await run((m) =>
        m.query(
          "UPDATE authorization_assignments SET status='revoked' WHERE tenant_id=$1 AND id=$2",
          [tenant.id, loginAssignment.id],
        ),
      );
      await provisioner.queue(tenant.id, owner.id, unassigned.id, tenant.appId);
      await provisioner.processTenant(tenant.id);
      await assert.rejects(() => auth.validate(tenant.id, `Bearer ${selfToken}`));
      await connector.provision({
        action: 'assign',
        externalId: newUser.id,
        attributes: {},
        entitlementId: 'platform.admin',
      });
      const concurrent = await Promise.allSettled(
        [owner.id, newUser.id].map((externalId) =>
          connector.provision({ action: 'disable', externalId, attributes: {} }),
        ),
      );
      assert.equal(concurrent.filter((r) => r.status === 'fulfilled').length, 1);
      assert.equal(concurrent.filter((r) => r.status === 'rejected').length, 1);
      assert.equal(
        (
          await run<any[]>((m) =>
            m.query('SELECT id FROM users WHERE tenant_id=$1 AND platform_is_admin(tenant_id,id)', [
              tenant.id,
            ]),
          )
        ).length,
        1,
      );
    } finally {
      await source.destroy();
      await admin.destroy();
    }
  },
);
