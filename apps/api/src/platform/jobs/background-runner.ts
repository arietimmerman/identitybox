import PgBoss from 'pg-boss';
import { DataSource } from 'typeorm';

export type BackgroundHandlers = Record<string, () => Promise<unknown>>;

/** PostgreSQL owns delivery, retries, scheduling and competing-worker exclusion.
 * Domain queues remain the transactional outbox, so a commit never depends on
 * an API process surviving long enough to notify the runner.
 */
export async function registerBackgroundJobs(boss: PgBoss, handlers: BackgroundHandlers) {
  for (const [name, handler] of Object.entries(handlers)) {
    await boss.createQueue(name, {
      policy: 'stately',
      retryLimit: 8,
      retryDelay: 5,
      retryBackoff: true,
      expireInSeconds: 3600,
      retentionSeconds: 86400,
    });
    // createQueue leaves existing queues untouched on worker upgrades.
    await boss.updateQueue(name, { deleteAfterSeconds: 86400 });
    await boss.work(name, { batchSize: 1, pollingIntervalSeconds: 1 }, async () => {
      await handler();
      // One pending successor per queue, even with several worker replicas.
      await boss.sendAfter(name, {}, {}, 2);
    });
    // Repairs a broken successor chain after a crash or exhausted retries.
    await boss.schedule(name, '* * * * *');
    await boss.send(name, {});
  }
}

export type ScheduledJob = { tenant_id: string; id: string };

/** Advancing the schedule and publishing its job must commit together. */
export async function dispatchSchedules(boss: PgBoss, source: DataSource) {
  await source.transaction(async (manager) => {
    const due: ScheduledJob[] = await manager.query('SELECT * FROM claim_due_scheduled_tasks()');
    for (const task of due) {
      const id = await boss.send('scheduled-task', task, {
        db: { executeSql: async (sql, values) => ({ rows: await manager.query(sql, values) }) },
      });
      if (!id) throw new Error('Scheduled job could not be persisted');
    }
  });
}
