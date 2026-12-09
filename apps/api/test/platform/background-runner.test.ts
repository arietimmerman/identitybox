import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import PgBoss from 'pg-boss';
import { DataSource } from 'typeorm';
import {
  dispatchSchedules,
  registerBackgroundJobs,
} from '../../src/platform/jobs/background-runner';

test('runner awaits handlers before publishing successors and leaves failures to pg-boss', async () => {
  let handler!: () => Promise<void>,
    completed = false;
  const sent: string[] = [];
  const boss = {
    createQueue: async (_name: string, options: any) => assert.equal(options.policy, 'stately'),
    updateQueue: async (name: string, options: unknown) => {
      assert.equal(name, 'test');
      assert.deepEqual(options, { deleteAfterSeconds: 86400 });
    },
    work: async (_name: string, _options: unknown, callback: typeof handler) => {
      handler = callback;
    },
    schedule: async (_name: string, cron: string) => assert.equal(cron, '* * * * *'),
    send: async () => sent.push('startup'),
    sendAfter: async () => {
      assert.equal(completed, true);
      sent.push('successor');
    },
  };
  await registerBackgroundJobs(boss as any, {
    test: async () => {
      completed = true;
    },
  });
  await handler();
  assert.deepEqual(sent, ['startup', 'successor']);
  await registerBackgroundJobs(boss as any, {
    test: async () => {
      throw new Error('database unavailable');
    },
  });
  await assert.rejects(handler(), /database unavailable/);
  assert.deepEqual(sent, ['startup', 'successor', 'startup']);
});

test('schedule publication uses the same transaction as claiming; publication failure rolls back', async () => {
  let rolledBack = false,
    writes = 0;
  const manager = {
    query: async (sql: string) => {
      if (sql.startsWith('SELECT')) return [{ tenant_id: 'tenant', id: 'schedule' }];
      writes++;
      return [{ id: 'job' }];
    },
  };
  const source = {
    transaction: async (work: Function) => {
      try {
        await work(manager);
      } catch (error) {
        rolledBack = true;
        throw error;
      }
    },
  };
  const boss = {
    send: async (_name: string, _data: unknown, options: any) => {
      assert.deepEqual(await options.db.executeSql('INSERT job', []), { rows: [{ id: 'job' }] });
      return null;
    },
  };
  await assert.rejects(dispatchSchedules(boss as any, source as any), /could not be persisted/);
  assert.equal(rolledBack, true);
  assert.equal(writes, 1);
});

test(
  'PostgreSQL runner preserves jobs across restart, excludes competing claims, and rolls back publication',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL,
  },
  async () => {
    const connectionString = process.env.TEST_ADMIN_DATABASE_URL!;
    const schema = `runner_test_${randomUUID().replaceAll('-', '')}`;
    const source = await new DataSource({ type: 'postgres', url: connectionString }).initialize();
    let boss = new PgBoss({ connectionString, schema, supervise: false, schedule: false });
    boss.on('error', () => {});
    try {
      await boss.start();
      await boss.createQueue('durable', { policy: 'stately', retryLimit: 2, retryDelay: 0 });
      const id = await boss.send('durable', { marker: 'survives restart' });
      await boss.stop();
      boss = new PgBoss({ connectionString, schema, supervise: false, schedule: false });
      boss.on('error', () => {});
      await boss.start();
      const claims = await Promise.all([boss.fetch('durable'), boss.fetch('durable')]);
      assert.equal(claims.flat().length, 1);
      assert.equal(claims.flat()[0].id, id);
      await boss.fail('durable', id!);
      const retry = await boss.fetch('durable');
      assert.equal(retry[0].id, id);
      await boss.complete('durable', id!);
      await assert.rejects(
        source.transaction(async (manager) => {
          await boss.send(
            'durable',
            {},
            {
              db: {
                executeSql: async (sql, values) => ({ rows: await manager.query(sql, values) }),
              },
            },
          );
          throw new Error('abort transaction');
        }),
        /abort transaction/,
      );
      assert.deepEqual(await boss.fetch('durable'), []);
      await boss.createQueue('existing', { policy: 'stately', deleteAfterSeconds: 604800 });
      const oldJob = await boss.send('existing', {});
      await boss.fetch('existing');
      await boss.complete('existing', oldJob!);
      await registerBackgroundJobs(boss, { existing: async () => {}, fresh: async () => {} });
      for (const name of ['existing', 'fresh']) {
        assert.equal((await boss.getQueue(name))?.deleteAfterSeconds, 86400);
        const [row] = await source.query(
          `SELECT deletion_seconds FROM "${schema}".job WHERE name=$1 AND id<>$2 LIMIT 1`,
          [name, oldJob],
        );
        assert.equal(row.deletion_seconds, 86400);
      }
      const [oldRow] = await source.query(
        `SELECT deletion_seconds FROM "${schema}".job WHERE id=$1`,
        [oldJob],
      );
      assert.equal(oldRow.deletion_seconds, 604800);
    } finally {
      await boss.stop();
      await source.query(`DROP SCHEMA "${schema}" CASCADE`);
      await source.destroy();
    }
  },
);

test('disabled schedules do not execute; schedule failures remain visible and are retried by the runner', async () => {
  const { Tasks } = await import('../../src/modules/tasks/tasks.service');
  let enabled = false,
    executions = 0,
    errorRecorded = false;
  const manager = {
    existsBy: async () => enabled,
    update: async (_entity: unknown, _where: unknown, value: any) => {
      errorRecorded = value.lastError.includes('retry');
    },
  };
  const tasks = new Tasks(
    { run: async (_tenant: string, _request: string, work: Function) => work(manager) } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  tasks.runSchedule = async () => {
    executions++;
    throw new Error('connector unavailable');
  };
  await tasks.runScheduledTask('tenant', 'schedule');
  assert.equal(executions, 0);
  enabled = true;
  await assert.rejects(tasks.runScheduledTask('tenant', 'schedule'), /connector unavailable/);
  assert.equal(executions, 1);
  assert.equal(errorRecorded, true);
});

test('provisioning retry commits queued work without executing it in the API', async () => {
  const { Provisioning } = await import('../../src/modules/provisioning/provisioning.service');
  const operation = { status: 'failed', attempts: 8, error: 'previous failure' };
  let saved = false;
  const manager = {
    findOneBy: async () => operation,
    findOneByOrFail: async () => operation,
    save: async () => {
      saved = true;
    },
  };
  const service = new Provisioning(
    { run: async (_tenant: string, _request: string, work: Function) => work(manager) } as any,
    {} as any,
    {} as any,
  );
  service.processTenant = async () => {
    assert.fail('API must not execute queued provisioning');
  };
  const result = await service.retry('tenant', 'actor', 'operation', 'application');
  assert.equal(saved, true);
  assert.equal(result.status, 'queued');
  assert.equal(result.attempts, 0);
});
