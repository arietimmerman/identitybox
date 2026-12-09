import { TenantForks } from './modules/tenants/tenant-forks.service';
import { GovernanceMetrics } from './modules/dashboard/governance-metrics.service';
import { AggregationTasks } from './modules/tasks/aggregation-tasks.service';
import { SegregationOfDuties } from './modules/segregation-of-duties/segregation-of-duties.service';
import { INestApplicationContext } from '@nestjs/common';
import { serialJobs } from './platform/jobs/serial-jobs';
import { NestFactory } from '@nestjs/core';
import PgBoss from 'pg-boss';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { AccessEmailWorker } from './modules/access-requests/access-requests.worker';
import { Certifications } from './modules/certifications/certifications.service';
import { DomainModule } from './modules/domain.module';
import { IdentityRefreshWorker } from './modules/identities/identity-refresh.worker';
import { Provisioning } from './modules/provisioning/provisioning.service';
import { RoleAssignmentWorker } from './modules/roles/role-assignment.worker';
import { Tasks } from './modules/tasks/tasks.service';
import {
  dispatchSchedules,
  registerBackgroundJobs,
  ScheduledJob,
} from './platform/jobs/background-runner';
import { logError } from './platform/observability/error-logging';

export async function startWorker(sharedApp?: INestApplicationContext) {
  const connectionString = process.env.WORKER_DATABASE_URL || process.env.ADMIN_DATABASE_URL;
  if (!connectionString)
    throw new Error(
      'WORKER_DATABASE_URL (or ADMIN_DATABASE_URL for local development) is required',
    );
  const app =
    sharedApp ??
    (await NestFactory.createApplicationContext(DomainModule, { abortOnError: false }));
  const run = sharedApp ? serialJobs() : <T>(task: () => Promise<T>) => task();
  const queueSource = new DataSource({
    type: 'postgres',
    url: connectionString,
    extra: { max: process.env.DEDICATED_TENANT_ID || process.env.PRODUCT_RELEASE_LINE ? 1 : 2 },
  });
  const boss = new PgBoss({
    connectionString,
    schema: 'identitybox_jobs',
    max: process.env.DEDICATED_TENANT_ID || process.env.PRODUCT_RELEASE_LINE ? 2 : 5,
  });
  boss.on('error', (error) => logError(error, { event: 'background-runner.error' }));
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      // Keep tenant connections alive until the runner has finished its handlers.
      await boss.stop({ graceful: true, timeout: 300000 });
      if (queueSource.isInitialized) await queueSource.destroy();
      if (!sharedApp) await app.close();
    })());
  try {
    await queueSource.initialize();
    await boss.start();
    await boss.createQueue('scheduled-task', {
      retryLimit: 8,
      retryDelay: 30,
      retryBackoff: true,
      expireInSeconds: 3600,
    });
    await boss.work<ScheduledJob>('scheduled-task', { batchSize: 1 }, async (jobs) => {
      for (const job of jobs)
        await run(() => app.get(Tasks).runScheduledTask(job.data.tenant_id, job.data.id));
    });
    const handlers = {
      'tenant-fork-deletion': () => app.get(TenantForks).purge(),
      'tenant-forks': () => app.get(TenantForks).drain(),
      'governance-metrics': () => app.get(GovernanceMetrics).drain(),
      'identity-refresh': () => app.get(IdentityRefreshWorker).drain(),
      'duty-scan': () => app.get(SegregationOfDuties).drain(),
      'role-assignment': () => app.get(RoleAssignmentWorker).drain(),
      aggregation: () => app.get(AggregationTasks).drain(),
      provisioning: () => app.get(Provisioning).drain(),
      schedules: () => dispatchSchedules(boss, queueSource),
      'certification-reminders': () => app.get(Certifications).remind(),
      'access-email': () => app.get(AccessEmailWorker).process(),
    };
    await registerBackgroundJobs(
      boss,
      Object.fromEntries(
        Object.entries(handlers).map(([name, handler]) => [name, () => run(handler)]),
      ),
    );
    return { boss, close };
  } catch (error) {
    await close();
    throw error;
  }
}

if (require.main === module) {
  process.on('uncaughtExceptionMonitor', (error) =>
    logError(error, { event: 'worker.uncaughtException' }),
  );
  void startWorker()
    .then((worker) => {
      for (const signal of ['SIGINT', 'SIGTERM'] as const)
        process.once(signal, () => {
          void worker.close().catch((error) => {
            logError(error, { event: 'worker.shutdown.error' });
            process.exitCode = 1;
          });
        });
    })
    .catch((error) => {
      logError(error, { event: 'worker.startup.error' });
      process.exitCode = 1;
    });
}
