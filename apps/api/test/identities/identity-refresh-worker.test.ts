import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { IdentityRefreshWorker } from '../../src/modules/identities/identity-refresh.worker';

test('worker drains every batch with at most two in flight, including overlapping polls', async () => {
  let remaining = 101,
    active = 0,
    maximum = 0,
    completed = 0;
  const source = {
    query: async () =>
      remaining-- > 0
        ? [
            {
              tenant_id: 'tenant',
              requested_by: 'actor',
              identity_type: 'human',
              id: String(remaining),
              lease_token: 'lease',
            },
          ]
        : [],
  };
  const identities = {
    processRefreshBatch: async (
      tenant: string,
      actor: string,
      key: string,
      _id: string,
      lease: string,
    ) => {
      assert.deepEqual([tenant, actor, key, lease], ['tenant', 'actor', 'human', 'lease']);
      maximum = Math.max(maximum, ++active);
      await setImmediate();
      active--;
      completed++;
    },
  };
  const worker = new IdentityRefreshWorker(source as any, identities as any);
  await Promise.all([worker.drain(), worker.drain(), worker.drain()]);
  assert.equal(completed, 101);
  assert.equal(maximum, 2);
  assert.equal(active, 0);
  await worker.onModuleDestroy();
});

test('shutdown finishes in-flight batches without claiming more work', async () => {
  let claims = 0,
    finished = 0;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const worker = new IdentityRefreshWorker(
    {
      query: async () => {
        claims++;
        return [
          {
            tenant_id: 'tenant',
            requested_by: 'actor',
            identity_type: 'human',
            id: String(claims),
            lease_token: 'lease',
          },
        ];
      },
    } as any,
    {
      processRefreshBatch: async () => {
        await blocked;
        finished++;
      },
    } as any,
  );
  const running = worker.drain();
  await setImmediate();
  const shutdown = worker.onModuleDestroy();
  assert.equal(finished, 0);
  release();
  await Promise.all([running, shutdown]);
  await worker.drain();
  assert.equal(claims, 2);
  assert.equal(finished, 2);
});

test('long batches renew their lease without overlapping heartbeats and stop renewing after completion', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let claimed = false,
    renewals = 0;
  let releaseBatch!: () => void, releaseHeartbeat!: () => void;
  const batch = new Promise<void>((resolve) => {
    releaseBatch = resolve;
  });
  const renewal = new Promise<void>((resolve) => {
    releaseHeartbeat = resolve;
  });
  const worker = new IdentityRefreshWorker(
    {
      query: async () => {
        if (claimed) return [];
        claimed = true;
        return [
          {
            tenant_id: 'tenant',
            requested_by: 'actor',
            identity_type: 'human',
            id: 'task',
            lease_token: 'lease',
          },
        ];
      },
    } as any,
    {
      processRefreshBatch: async () => batch,
      run: async (tenant: string, actor: string, work: any) => {
        assert.deepEqual([tenant, actor], ['tenant', 'actor']);
        await work({
          update: async (_entity: unknown, where: unknown, values: any) => {
            assert.deepEqual(where, {
              tenantId: 'tenant',
              id: 'task',
              status: 'running',
              leaseToken: 'lease',
            });
            assert.equal(values.leaseExpiresAt(), "clock_timestamp() + interval '5 minutes'");
            renewals++;
            await renewal;
          },
        });
      },
    } as any,
  );
  const draining = worker.drain();
  await setImmediate();
  t.mock.timers.tick(30000);
  assert.equal(renewals, 1);
  t.mock.timers.tick(60000);
  assert.equal(renewals, 1);
  releaseHeartbeat();
  releaseBatch();
  await draining;
  t.mock.timers.tick(60000);
  assert.equal(renewals, 1);
  await worker.onModuleDestroy();
});
