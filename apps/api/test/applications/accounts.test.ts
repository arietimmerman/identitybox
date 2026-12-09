import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AccountQuery, CorrelateAccount } from '../../src/modules/applications/accounts.dto';
import { Accounts } from '../../src/modules/applications/accounts.service';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { ConflictException, NotFoundException } from '@nestjs/common';

test('account filters and manual correlation reject invalid input', async () => {
  assert.equal(
    (await validate(plainToInstance(AccountQuery, { offset: '25', correlation: 'unlinked' })))
      .length,
    0,
  );
  assert.equal(
    (await validate(plainToInstance(CorrelateAccount, { identityId: null, version: 1 }))).length,
    0,
  );
  assert.equal(
    (await validate(plainToInstance(AccountQuery, { correlation: 'manual' }))).length,
    0,
  );
  for (const input of [
    { offset: -1 },
    { limit: 101 },
    { correlation: 'any' },
    { status: 'invalid' },
    { applicationId: 'invalid' },
    { identityId: 'invalid' },
    { id: 'invalid' },
  ])
    assert.ok((await validate(plainToInstance(AccountQuery, input))).length);
  for (const input of [
    {},
    { identityId: randomUUID(), version: 0 },
    { identityId: 'bad', version: 1 },
  ])
    assert.ok((await validate(plainToInstance(CorrelateAccount, input))).length);
});

test('manual correlation locks accounts and checks version and tenant identity before saving', async () => {
  const tenant = randomUUID(),
    actor = randomUUID(),
    id = randomUUID(),
    identityId = randomUUID();
  let account: any = { id, tenantId: tenant, identityId: null, version: 2 },
    identity: any = { id: identityId },
    saves = 0;
  const service = new Accounts({
    run: async (t: string, _request: string, work: any, a: string) => {
      assert.equal(t, tenant);
      assert.equal(a, actor);
      return work({
        findOne: async (_entity: any, options: any) => {
          assert.deepEqual(options, {
            where: { tenantId: tenant, id },
            lock: { mode: 'pessimistic_write' },
          });
          return account;
        },
        findOneByOrFail: async () => ({ connectorConfig: {} }),
        findOneBy: async (_entity: any, where: any) => {
          assert.deepEqual(where, { tenantId: tenant, id: identityId });
          return identity;
        },
        save: async (value: any) => {
          saves++;
          return value;
        },
      });
    },
  } as unknown as TenantContext);
  await assert.rejects(
    service.correlate(tenant, actor, id, { identityId, version: 1 }),
    ConflictException,
  );
  identity = null;
  await assert.rejects(
    service.correlate(tenant, actor, id, { identityId, version: 2 }),
    NotFoundException,
  );
  assert.equal(saves, 0);
  identity = { id: identityId };
  assert.equal(
    (await service.correlate(tenant, actor, id, { identityId, version: 2 })).identityId,
    identityId,
  );
  assert.equal(account.manuallyCorrelated, true);
  account.identityId = randomUUID();
  assert.equal(
    (await service.correlate(tenant, actor, id, { identityId, version: 2 })).identityId,
    identityId,
  );
  assert.equal(saves, 2);
  await assert.rejects(
    service.correlate(tenant, actor, id, { identityId: null, version: 1 }),
    ConflictException,
  );
  const reset = await service.correlate(tenant, actor, id, { identityId: null, version: 2 });
  assert.equal(reset.identityId, null);
  assert.equal(reset.manuallyCorrelated, false);
  assert.equal(saves, 3);
  account.identityId = identityId;
  account.manuallyCorrelated = false;
  await assert.rejects(
    service.correlate(tenant, actor, id, { identityId: null, version: 2 }),
    ConflictException,
  );
  assert.equal(account.identityId, identityId);
  assert.equal(saves, 3);
  account = null;
  await assert.rejects(
    service.correlate(tenant, actor, id, { identityId, version: 2 }),
    NotFoundException,
  );
});

test('account listing scopes joins and filters and exposes only identity and application summaries', async () => {
  const tenantId = randomUUID(),
    applicationId = randomUUID(),
    identityId = randomUUID();
  const account = { id: randomUUID(), tenantId, applicationId, identityId, username: 'a' };
  const conditions: any[] = [],
    joins: string[] = [];
  const query: any = {};
  for (const method of ['where', 'andWhere', 'orderBy', 'addOrderBy', 'skip', 'take'])
    query[method] = (...args: any[]) => {
      conditions.push([method, ...args]);
      return query;
    };
  query.leftJoin = (_entity: any, _alias: string, condition: string) => {
    joins.push(condition);
    return query;
  };
  query.getManyAndCount = async () => [[account], 1];
  const service = new Accounts({
    run: async (_tenant: string, _request: string, work: any) =>
      work({
        findOneByOrFail: async () => ({ connectorConfig: {} }),
        findOneBy: async (_entity: any, where: any) => {
          assert.deepEqual(where, { tenantId, id: applicationId });
          return { connectorConfig: {} };
        },
        createQueryBuilder: () => query,
        find: async (_entity: any, options: any) => {
          assert.equal(options.where.tenantId, tenantId);
          return options.select.name
            ? [{ id: applicationId, name: 'Mail' }]
            : [{ id: identityId, displayName: 'Alice', email: 'alice@example.test' }];
        },
      }),
  } as unknown as TenantContext);
  const result = await service.list(
    tenantId,
    'actor',
    plainToInstance(AccountQuery, {
      id: account.id,
      search: '100%_!',
      correlation: 'linked',
      applicationId,
      identityId,
      status: 'active',
      accountType: 'service',
      offset: 25,
    }),
  );
  assert.ok(joins.every((join) => join.includes('tenantId = account.tenantId')));
  assert.ok(conditions.some((c) => c[0] === 'where' && c[2].tenantId === tenantId));
  assert.ok(conditions.some((c) => c[1] === 'account.identityId IS NOT NULL'));
  assert.ok(conditions.some((c) => c[2]?.search === '%100!%!_!!%'));
  assert.ok(conditions.some((c) => c[0] === 'skip' && c[1] === 25));
  assert.deepEqual(result.items[0].application, { id: applicationId, name: 'Mail' });
  assert.equal(result.items[0].identity?.displayName, 'Alice');
  assert.ok(
    conditions.some(
      (c) => c[1] === 'account.accountType = :accountType' && c[2].accountType === 'service',
    ),
  );
  assert.deepEqual(result.typeOptions, [{ key: 'user', label: 'User accounts' }]);
  assert.ok(
    conditions.some(
      (c) => c[1] === 'account.identityId = :identityId' && c[2].identityId === identityId,
    ),
  );
  assert.ok(conditions.some((c) => c[1] === 'account.id = :id' && c[2].id === account.id));
  assert.equal(result.total, 1);
  await service.list(tenantId, 'actor', plainToInstance(AccountQuery, { correlation: 'manual' }));
  assert.ok(
    conditions.some((c) => c[1] === 'account.manuallyCorrelated = :manual' && c[2].manual === true),
  );
});

test(
  'manual links persist until reset, then automatic correlation matches or leaves unlinked with RLS and audit attribution',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { DataSource } = await import('typeorm');
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const { Correlations } = await import('../../src/modules/applications/correlation.service');
    const { Account } = await import('../../src/modules/applications/account.entities');
    const admin = await adminSource().initialize();
    await admin.runMigrations({ transaction: 'all' });
    const source = await new DataSource(databaseOptions()).initialize();
    try {
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Manual ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Other ${randomUUID()}`,
      ]);
      const [application] = await admin.query(
        "INSERT INTO applications(tenant_id,name) VALUES($1,'Mail') RETURNING id",
        [tenant.id],
      );
      const [identity] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name,email) VALUES($1,'Alice','alice@example.test') RETURNING id",
        [tenant.id],
      );
      const context = new TenantContext(source),
        service = new Accounts(context);
      const actor = randomUUID();
      const correlations = new Correlations({} as any);
      const config = {
        mode: 'attribute' as const,
        accountPath: ['attributes', 'mail'],
        identityPath: ['email'],
        ignoreCase: false,
      };
      for (const [externalId, mail] of [
        ['matched', 'alice@example.test'],
        ['unmatched', 'missing@example.test'],
      ]) {
        const [row] = await admin.query(
          'INSERT INTO accounts(tenant_id,application_id,external_id,username) VALUES($1,$2,$3,$3) RETURNING id,version',
          [tenant.id, application.id, externalId],
        );
        let account = await service.correlate(tenant.id, actor, row.id, {
          identityId: identity.id,
          version: row.version,
        });
        const keys = new Map([[JSON.stringify(['user', externalId]), mail]]);
        const apply = () =>
          context.run(
            tenant.id,
            randomUUID(),
            (m) => correlations.apply(m, tenant.id, application.id, config, keys),
            actor,
          );
        assert.equal((await apply()).linked, 0);
        assert.equal(
          (
            await service.list(
              tenant.id,
              actor,
              Object.assign(new AccountQuery(), { correlation: 'manual' }),
            )
          ).total,
          1,
        );
        await assert.rejects(
          service.correlate(other.id, actor, row.id, {
            identityId: null,
            version: account.version,
          }),
          NotFoundException,
        );
        account = await service.correlate(tenant.id, actor, row.id, {
          identityId: null,
          version: account.version,
        });
        assert.equal(account.identityId, null);
        assert.equal(account.manuallyCorrelated, false);
        assert.equal(
          (
            await service.list(
              tenant.id,
              actor,
              Object.assign(new AccountQuery(), { correlation: 'manual' }),
            )
          ).total,
          0,
        );
        await apply();
        const observed = await context.run(
          tenant.id,
          randomUUID(),
          (m) => m.findOneByOrFail(Account, { id: row.id, tenantId: tenant.id }),
          actor,
        );
        assert.equal(observed.identityId, externalId === 'matched' ? identity.id : null);
        assert.equal(observed.manuallyCorrelated, false);
        const audit = await admin.query(
          "SELECT actor,after_data FROM audit_events WHERE tenant_id=$1 AND entity_id=$2 AND after_data->>'manually_correlated'='false' AND before_data->>'manually_correlated'='true'",
          [tenant.id, row.id],
        );
        assert.equal(audit.length, 1);
        assert.equal(audit[0].actor, actor);
        assert.equal(audit[0].after_data.identity_id, null);
      }
    } finally {
      await source.destroy();
      await admin.destroy();
    }
  },
);

test('account entitlements are scoped to the selected tenant and account with bounded search', async () => {
  const tenant = randomUUID(),
    account = randomUUID(),
    actor = randomUUID();
  const calls: any[] = [];
  const service = new Accounts({
    run: async (t: string, _r: string, work: any, a: string) => {
      assert.equal(t, tenant);
      assert.equal(a, actor);
      return work({
        existsBy: async (_entity: unknown, where: unknown) => {
          assert.deepEqual(where, { tenantId: tenant, id: account });
          return true;
        },
        query: async (sql: string, args: unknown[]) => {
          calls.push(args);
          assert.match(sql, /membership.tenant_id=\$1 AND membership.account_id=\$2/);
          return sql.includes('count(*)')
            ? [{ total: 1 }]
            : [{ id: 'entitlement', name: 'Reader' }];
        },
      });
    },
  } as any);
  const result = await service.entitlements(tenant, actor, account, {
    search: '100%',
    limit: 25,
    offset: 50,
  });
  assert.equal(result.total, 1);
  assert.deepEqual(calls[1], [tenant, account, '%100!%%', 25, 50]);
});
