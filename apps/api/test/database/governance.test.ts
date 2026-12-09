import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { Role } from '../../src/modules/roles/role.entity';
import { replaceIdentityAttributes } from '../../src/modules/identities/identity-attributes';
import { IdentityAttributeDefinition } from '../../src/modules/identities/identity-configuration.entities';
import { Identity } from '../../src/modules/identities/identity.entity';
import { Application } from '../../src/modules/applications/application.entity';
import { Account, AccountAuthorization } from '../../src/modules/applications/account.entities';
import {
  Authorization,
  AuthorizationAssignment,
} from '../../src/modules/applications/entitlement.entities';
import {
  RoleAssignment,
  RoleInclusion,
  RoleAuthorization,
} from '../../src/modules/roles/role-membership.entities';

test(
  'governance persistence, isolation, hierarchy and evidence',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const { TenantContext } = await import('../../src/platform/database/tenant-context');
    const admin = await adminSource().initialize();
    const app = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Governance ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Governance ${randomUUID()}`,
      ]);
      const ctx = new TenantContext(app);
      const run = <T>(work: (manager: EntityManager) => Promise<T>) =>
        ctx.run(tenant.id, 'governance-test', work, 'test:governance');
      const data = await run(async (m) => {
        const identity = await m.save(
          Identity,
          m.create(Identity, { tenantId: tenant.id, displayName: 'Alice' }),
        );
        const application = await m.save(
          Application,
          m.create(Application, { tenantId: tenant.id, name: 'ERP', ownerIdentityId: identity.id }),
        );
        const secondApp = await m.save(
          Application,
          m.create(Application, { tenantId: tenant.id, name: 'CRM' }),
        );
        const account = await m.save(
          Account,
          m.create(Account, {
            tenantId: tenant.id,
            applicationId: application.id,
            externalId: '123',
            username: 'alice',
            identityId: identity.id,
          }),
        );
        await m.save(
          Account,
          m.create(Account, {
            tenantId: tenant.id,
            applicationId: application.id,
            externalId: '456',
            username: 'alice-admin',
            identityId: identity.id,
          }),
        );
        const orphan = await m.save(
          Account,
          m.create(Account, {
            tenantId: tenant.id,
            applicationId: secondApp.id,
            externalId: '123',
            username: 'unknown',
          }),
        );
        assert.equal(orphan.identityId, null);
        const authorization = await m.save(
          Authorization,
          m.create(Authorization, {
            tenantId: tenant.id,
            applicationId: application.id,
            externalId: 'read',
            name: 'Read Ledger',
            kind: 'permission',
          }),
        );
        const roles = await m.save(
          Role,
          ['Analyst', 'Reader', 'Employee'].map((name) =>
            m.create(Role, { tenantId: tenant.id, name }),
          ),
        );
        await m.save(
          RoleInclusion,
          m.create(RoleInclusion, {
            tenantId: tenant.id,
            roleId: roles[0].id,
            includedRoleId: roles[1].id,
          }),
        );
        await m.save(
          RoleInclusion,
          m.create(RoleInclusion, {
            tenantId: tenant.id,
            roleId: roles[1].id,
            includedRoleId: roles[2].id,
          }),
        );
        await m.save(
          RoleAuthorization,
          m.create(RoleAuthorization, {
            tenantId: tenant.id,
            roleId: roles[1].id,
            authorizationId: authorization.id,
          }),
        );
        await m.save(
          RoleAssignment,
          m.create(RoleAssignment, {
            tenantId: tenant.id,
            identityId: identity.id,
            roleId: roles[0].id,
            source: 'manual',
            reason: 'Finance duties',
          }),
        );
        await m.save(
          AuthorizationAssignment,
          m.create(AuthorizationAssignment, {
            tenantId: tenant.id,
            identityId: identity.id,
            authorizationId: authorization.id,
            source: 'exception',
          }),
        );
        assert.equal(
          await m.count(AccountAuthorization),
          0,
          'intended access does not fabricate observed access',
        );
        await m.save(
          AccountAuthorization,
          m.create(AccountAuthorization, {
            tenantId: tenant.id,
            applicationId: application.id,
            accountId: account.id,
            authorizationId: authorization.id,
            source: 'import',
          }),
        );
        return { identity, application, secondApp, account, authorization, roles, orphan };
      });
      await run(async (m) => {
        await m.save(
          IdentityAttributeDefinition,
          m.create(IdentityAttributeDefinition, {
            tenantId: tenant.id,
            key: 'department',
            displayName: 'Department',
            dataType: 'string',
            required: true,
          }),
        );
        await replaceIdentityAttributes(m, tenant.id, data.identity.id, {
          department: 'Engineering',
        });
        assert.deepEqual((await m.findOneByOrFail(Identity, { id: data.identity.id })).attributes, {
          department: 'Engineering',
        });
        const source = {
          id: '123',
          userName: 'alice',
          active: true,
          groups: [{ id: 'g1' }],
          extension: { counter: 3, optional: null },
        };
        await m.update(Account, data.account.id, { attributes: source });
        assert.deepEqual(
          (await m.findOneByOrFail(Account, { id: data.account.id })).attributes,
          source,
        );
        await m.update(Account, data.account.id, { attributes: { id: '123' } });
        assert.deepEqual(
          (await m.findOneByOrFail(Account, { id: data.account.id })).attributes,
          { id: '123' },
          'full snapshots replace removed attributes',
        );
        await m.update(Authorization, data.authorization.id, { attributes: source });
        assert.deepEqual(
          (await m.findOneByOrFail(Authorization, { id: data.authorization.id })).attributes,
          source,
        );
      });
      await assert.rejects(
        run((m) => replaceIdentityAttributes(m, tenant.id, data.identity.id, { department: 42 })),
      );
      const reject = async (sql: string, params: unknown[], code: string) =>
        assert.rejects(
          run((m) => m.query(sql, params)),
          (e: any) => e.driverError?.code === code,
        );
      await reject(
        'INSERT INTO accounts(tenant_id,application_id,external_id,username) VALUES($1,$2,$3,$4)',
        [tenant.id, data.application.id, '123', 'duplicate'],
        '23505',
      );
      await reject(
        'INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username) VALUES($1,$2,$3,$4,$5)',
        [other.id, data.application.id, data.identity.id, 'cross-tenant', 'bad'],
        '42501',
      );
      // A privileged writer bypassing RLS still cannot create a cross-tenant relationship.
      await assert.rejects(
        admin.query(
          'INSERT INTO accounts(tenant_id,application_id,external_id,username) VALUES($1,$2,$3,$4)',
          [other.id, data.application.id, 'cross-tenant', 'bad'],
        ),
        (e: any) => e.driverError?.code === '23503',
      );
      await reject(
        'INSERT INTO account_authorizations(tenant_id,application_id,account_id,authorization_id,source) VALUES($1,$2,$3,$4,$5)',
        [tenant.id, data.secondApp.id, data.orphan.id, data.authorization.id, 'import'],
        '23503',
      );
      await reject(
        'INSERT INTO role_assignments(tenant_id,identity_id,role_id,source,valid_from,valid_until) VALUES($1,$2,$3,$4,now(),now())',
        [tenant.id, data.identity.id, data.roles[0].id, 'manual'],
        '23514',
      );
      await reject(
        'INSERT INTO role_inclusions(tenant_id,role_id,included_role_id) VALUES($1,$2,$3)',
        [tenant.id, data.roles[2].id, data.roles[0].id],
        '23514',
      );
      await reject(
        'INSERT INTO role_inclusions(tenant_id,role_id,included_role_id) VALUES($1,$2,$2)',
        [tenant.id, data.roles[0].id],
        '23514',
      );
      await run(async (m) => {
        await m.update(Identity, data.identity.id, { displayName: 'Alice Updated' });
        assert.equal((await m.findOneByOrFail(Identity, { id: data.identity.id })).version, 3);
        const audit = await m.query(
          'SELECT actor, request_id FROM audit_events WHERE entity_id=$1 ORDER BY sequence DESC',
          [data.identity.id],
        );
        assert.equal(audit[0].actor, 'test:governance');
        assert.equal(audit[0].request_id, 'governance-test');
      });
      await ctx.run(other.id, 'other', async (m) => {
        for (const entity of [
          IdentityAttributeDefinition,
          Identity,
          Application,
          Account,
          Authorization,
          Role,
          RoleAssignment,
          AuthorizationAssignment,
          RoleInclusion,
          RoleAuthorization,
          AccountAuthorization,
        ]) {
          assert.equal(await m.count(entity), 0);
        }
      });
      // Exercise the role editor API against the real hierarchy and tenant constraints.
      const { Roles } = await import('../../src/modules/roles/roles.service');
      const queued: string[] = [];
      const service = new Roles(
        ctx,
        {} as any,
        {
          queueIn: async (
            _m: unknown,
            _tenant: string,
            application: Application,
            identity: Identity,
          ) => {
            queued.push(`${identity.id}:${application.id}`);
          },
        } as any,
      );
      const reader = await service.detail(tenant.id, 'test', data.roles[1].id);
      assert.deepEqual(
        reader.includedRoles.map((role) => role.id),
        [data.roles[2].id],
      );
      await assert.rejects(
        service.save(
          tenant.id,
          'test',
          {
            name: 'Employee',
            version: data.roles[2].version,
            includedRoleIds: [data.roles[0].id],
          },
          data.roles[2].id,
        ),
        /cycle/,
      );
      assert.equal(
        (await service.detail(tenant.id, 'test', data.roles[2].id)).includedRoles.length,
        0,
      );
      const foreign = await ctx.run(other.id, 'test', (m) =>
        m.save(Role, m.create(Role, { tenantId: other.id, name: 'Foreign' })),
      );
      await assert.rejects(
        service.save(
          tenant.id,
          'test',
          {
            name: reader.name,
            version: reader.version,
            includedRoleIds: [foreign.id],
          },
          reader.id,
        ),
        /not found in this tenant/,
      );
      const { desiredAuthorizations } = await import(
        '../../src/modules/provisioning/access-fulfillment'
      );
      await run((m) =>
        m.delete(AuthorizationAssignment, { tenantId: tenant.id, identityId: data.identity.id }),
      );
      await run(async (m) =>
        assert.deepEqual(
          await desiredAuthorizations(m, tenant.id, data.identity.id, data.application.id),
          [data.authorization.id],
        ),
      );
      const analyst = await service.detail(tenant.id, 'test', data.roles[0].id);
      await service.save(
        tenant.id,
        'test',
        { name: analyst.name, version: analyst.version, includedRoleIds: [] },
        analyst.id,
      );
      assert.deepEqual(queued, [`${data.identity.id}:${data.application.id}`]);
      await run(async (m) =>
        assert.deepEqual(
          await desiredAuthorizations(m, tenant.id, data.identity.id, data.application.id),
          [],
        ),
      );
      const concurrentRoles = await run((m) =>
        m.save(
          Role,
          ['Concurrent A', 'Concurrent B'].map((name) =>
            m.create(Role, { tenantId: tenant.id, name }),
          ),
        ),
      );
      const edges = await Promise.allSettled(
        [0, 1].map((i) =>
          run((m) =>
            m.save(
              RoleInclusion,
              m.create(RoleInclusion, {
                tenantId: tenant.id,
                roleId: concurrentRoles[i].id,
                includedRoleId: concurrentRoles[1 - i].id,
              }),
            ),
          ),
        ),
      );
      assert.equal(
        edges.filter((result) => result.status === 'fulfilled').length,
        1,
        'opposing concurrent edges cannot both commit',
      );
      const rejected = edges.find(
        (result) => result.status === 'rejected',
      ) as PromiseRejectedResult;
      assert.ok(['23514', '40P01'].includes(rejected.reason.driverError.code));
      assert.equal(
        (await app.query('SELECT * FROM identities')).length,
        0,
        'no context fails closed',
      );
      await reject(
        'UPDATE identities SET id=$1 WHERE id=$2',
        [randomUUID(), data.identity.id],
        'P0001',
      );
    } finally {
      await app.destroy();
      await admin.destroy();
    }
  },
);
