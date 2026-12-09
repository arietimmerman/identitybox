import { BadRequestException } from '@nestjs/common';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { ApplicationsController } from '../../src/modules/applications/applications.operations';
import { Applications } from '../../src/modules/applications/applications.service';
import { Authorization } from '../../src/modules/applications/entitlement.entities';

test('entitlement directory applies tenant, application, search and pagination before loading summaries', async () => {
  const tenant = randomUUID(),
    applicationId = randomUUID(),
    id = randomUUID();
  const calls: any[] = [];
  const query: any = {};
  for (const name of ['where', 'andWhere', 'orderBy', 'addOrderBy', 'skip', 'take'])
    query[name] = (...args: any[]) => {
      calls.push([name, ...args]);
      return query;
    };
  query.getManyAndCount = async () => [[{ id, applicationId }], 76];
  const controller = new ApplicationsController(
    {
      run: async (t: string, actor: string, work: any) => {
        assert.equal(t, tenant);
        assert.equal(actor, 'actor');
        return work({
          createQueryBuilder: (entity: any) => {
            assert.equal(entity, Authorization);
            return query;
          },
          findBy: async () => [{ id: applicationId, name: 'Mail' }],
          query: async (sql: string, params: any[]) => {
            assert.ok(sql.includes('authorization_id = ANY($2::uuid[])'));
            assert.deepEqual(params, [tenant, [id]]);
            return [{ authorizationId: id, count: '3' }];
          },
        });
      },
    } as unknown as Applications,
    {} as any,
  );
  const result: any = await controller.entitlements(
    tenant,
    { userId: 'actor' } as any,
    '25',
    applicationId,
    '100%_!',
  );
  assert.equal(result.total, 76);
  assert.equal(result.offset, 25);
  assert.equal(result.items[0].memberCount, 3);
  assert.ok(calls.some((c) => c[0] === 'where' && c[2].tenant === tenant));
  assert.ok(calls.some((c) => c[2]?.applicationId === applicationId));
  assert.ok(calls.some((c) => c[2]?.search === '%100!%!_!!%'));
  assert.ok(calls.some((c) => c[0] === 'skip' && c[1] === 25));
  assert.ok(calls.some((c) => c[0] === 'take' && c[1] === 25));
  calls.length = 0;
  await controller.entitlements(tenant, { userId: 'actor' } as any, '0', undefined, '', id);
  assert.ok(calls.some((c) => c[2]?.id === id));
  const firstPage = await controller.entitlements(tenant, { userId: 'actor' } as any);
  assert.equal(firstPage.offset, 0);
  assert.equal(firstPage.limit, 25);
  assert.ok(Array.isArray(firstPage.items));
  await assert.rejects(
    async () => controller.entitlements(tenant, {} as any, '0', undefined, '', undefined, '101'),
    BadRequestException,
  );
});

test('entitlement directory rejects malformed filters before database access', () => {
  const controller = new ApplicationsController({} as Applications, {} as any);
  for (const offset of ['-1', 'NaN', '1.5', '10000001'])
    assert.throws(() => controller.entitlements('tenant', {} as any, offset), BadRequestException);
  assert.throws(
    () => controller.entitlements('tenant', {} as any, '0', 'invalid'),
    BadRequestException,
  );
  assert.throws(
    () => controller.entitlements('tenant', {} as any, '0', undefined, 'x'.repeat(201)),
    BadRequestException,
  );
});

test('application overview requests counts and bounded history without loading another inventory listing', async () => {
  const tenant = randomUUID(),
    applicationId = randomUUID();
  const controller = new ApplicationsController(
    {
      find: async (_manager: any, t: string, id: string) => {
        assert.equal(t, tenant);
        assert.equal(id, applicationId);
      },
      run: async (_tenant: string, _actor: string, work: any) =>
        work({
          count: async (entity: any, options: any) => {
            assert.deepEqual(options.where, { tenantId: tenant, applicationId });
            return entity === Authorization ? 1000000 : 100000;
          },
          query: async (sql: string, params: any[]) => {
            assert.ok(sql.includes('LIMIT 20'));
            assert.deepEqual(params, [tenant, applicationId]);
            return [];
          },
        }),
    } as unknown as Applications,
    {} as any,
  );
  assert.deepEqual(
    await controller.inventory(
      tenant,
      { userId: 'actor' } as any,
      applicationId,
      '0',
      undefined,
      undefined,
      'true',
    ),
    {
      accountCount: 100000,
      authorizationCount: 1000000,
      runs: [],
    },
  );
});
