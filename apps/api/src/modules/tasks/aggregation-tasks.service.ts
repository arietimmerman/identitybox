import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { requestAttribution } from '../../platform/database/request-attribution';
import { TenantContext } from '../../platform/database/tenant-context';
import { Application } from '../applications/application.entity';
import { Applications } from '../applications/applications.service';
import { createConnector } from '../applications/connectors/connectors.registry';

type Task = {
  inherited?: boolean;
  id: string;
  application_id: string;
  actor: string;
  impersonator_id: string | null;
  csv: string | null;
  attempts: number;
  status: string;
  version: number;
};

export function aggregationCapability(
  app: Pick<Application, 'connectorType' | 'connectorConfig' | 'status'>,
) {
  if (!app.connectorType) return false;
  try {
    return createConnector(app.connectorType, app.connectorConfig, {
      tenant: '',
      actor: '',
      secret: '',
    }).supports('aggregate');
  } catch {
    return false;
  }
}

@Injectable()
export class AggregationTasks {
  constructor(
    private readonly context: TenantContext,
    private readonly applications: Applications,
    private readonly source: DataSource,
  ) {}
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  async queue(tenant: string, actor: string, applicationId: string, csv?: string) {
    return this.run(tenant, actor, async (m) => {
      const app = await m.findOne(Application, {
        where: { tenantId: tenant, id: applicationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!app) throw new NotFoundException('Application not found');
      if (app.status !== 'active' || !aggregationCapability(app))
        throw new BadRequestException(
          'Activate and configure aggregation for this application first',
        );
      if (app.connectorType === 'csv' && (!csv || Buffer.byteLength(csv, 'utf8') > 5 * 1024 * 1024))
        throw new BadRequestException('Upload a CSV file of at most 5 MB');
      if (app.connectorType !== 'csv' && csv !== undefined)
        throw new BadRequestException('This application does not accept CSV uploads');
      const [pending] = await m.query(
        "SELECT id,status FROM aggregation_tasks WHERE tenant_id=$1 AND application_id=$2 AND status IN ('queued','running')",
        [tenant, applicationId],
      );
      if (pending) {
        if (csv !== undefined)
          throw new ConflictException(
            'An import is already queued or running for this application',
          );
        return pending;
      }
      // A replacement import must not be overwritten by automatic retries of an older upload.
      await m.query(
        "UPDATE aggregation_tasks SET status='superseded',csv=NULL WHERE tenant_id=$1 AND application_id=$2 AND status='failed'",
        [tenant, applicationId],
      );
      const [task] = await m.query(
        `INSERT INTO aggregation_tasks(tenant_id,application_id,actor,csv,impersonator_id) VALUES($1,$2,$3,$4,nullif(current_setting('app.impersonator_id',true),'')::uuid) RETURNING id,status`,
        [tenant, applicationId, actor, csv ?? null],
      );
      return task;
    });
  }
  async retry(tenant: string, actor: string, id: string) {
    return this.run(tenant, actor, async (m) => {
      // Serialize retries with new queues for the same application.
      const [item] = await m.query(
        'SELECT application_id FROM aggregation_tasks WHERE tenant_id=$1 AND id=$2',
        [tenant, id],
      );
      if (!item) throw new NotFoundException('Aggregation task not found');
      await m.findOne(Application, {
        where: { tenantId: tenant, id: item.application_id },
        lock: { mode: 'pessimistic_write' },
      });
      const [task]: Task[] = await m.query(
        'SELECT * FROM aggregation_tasks WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
        [tenant, id],
      );
      if (task.inherited)
        throw new ConflictException(
          'Inherited evidence cannot be retried; start a new aggregation',
        );
      if (task.status !== 'failed') throw new ConflictException('Only failed tasks can be retried');
      const [pending] = await m.query(
        "SELECT id FROM aggregation_tasks WHERE tenant_id=$1 AND application_id=$2 AND status IN ('queued','running')",
        [tenant, task.application_id],
      );
      if (pending) throw new ConflictException('An aggregation is already queued or running');
      const [result] = await m.query(
        "UPDATE aggregation_tasks SET status='queued',actor=$3,impersonator_id=nullif(current_setting('app.impersonator_id',true),'')::uuid,attempts=0,error=NULL,lease_until=NULL,next_attempt_at=now(),finished_at=NULL WHERE tenant_id=$1 AND id=$2 RETURNING id,status",
        [tenant, id, actor],
      );
      return result[0];
    });
  }
  async drain() {
    const tenants: { tenant_id: string }[] = await this.source.query(
      'SELECT * FROM due_aggregation_task_tenants()',
    );
    let next = 0;
    const failures: unknown[] = [];
    // Two independent lanes keep a slow tenant from monopolizing the worker,
    // while bounding connector buffers and database connections.
    await Promise.all(
      Array.from({ length: Math.min(2, tenants.length) }, async () => {
        while (next < tenants.length) {
          const tenant = tenants[next++].tenant_id;
          try {
            await this.processTenant(tenant);
          } catch (error) {
            failures.push(error);
          }
        }
      }),
    );
    if (failures.length) throw failures[0];
  }
  async processTenant(tenant: string) {
    // The session lock prevents two workers from recovering/executing the same tenant's imports.
    const runner = this.source.createQueryRunner();
    await runner.connect();
    let locked = false;
    try {
      const [lock] = await runner.query(
        'SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired',
        [`aggregation-tasks:${tenant}`],
      );
      locked = lock.acquired;
      if (!locked) return;
      const task: Task | undefined = await this.run(tenant, 'system:aggregation', async (m) => {
        // A surviving worker holds the lock, so expired leases can be recovered safely.
        await m.query(
          "UPDATE aggregation_tasks t SET status='succeeded',csv=NULL,lease_until=NULL,finished_at=r.finished_at,error=NULL FROM aggregation_runs r WHERE t.tenant_id=$1 AND t.status='running' AND t.lease_until<=now() AND r.tenant_id=t.tenant_id AND r.id=t.run_id AND r.status='succeeded'",
          [tenant],
        );
        await m.query(
          "UPDATE aggregation_tasks SET status='failed',error='Worker interrupted; retrying',lease_until=NULL,next_attempt_at=now() WHERE tenant_id=$1 AND status='running' AND lease_until<=now()",
          [tenant],
        );
        await m.query(
          `UPDATE aggregation_runs r SET status='failed',error='Worker interrupted; retry',finished_at=now()
          WHERE r.tenant_id=$1 AND r.status='running' AND NOT EXISTS(SELECT 1 FROM aggregation_tasks t WHERE t.tenant_id=r.tenant_id AND t.run_id=r.id AND t.status='running')`,
          [tenant],
        );
        await m.query(
          `DELETE FROM aggregation_stage WHERE sequence IN (
          SELECT s.sequence FROM aggregation_stage s JOIN aggregation_runs r ON r.tenant_id=s.tenant_id AND r.id=s.run_id
          WHERE s.tenant_id=$1 AND r.status<>'running' ORDER BY s.sequence LIMIT 10000)`,
          [tenant],
        );
        let [row] = await m.query(
          "SELECT * FROM aggregation_tasks t WHERE tenant_id=$1 AND status IN ('queued','failed') AND attempts<3 AND next_attempt_at<=now() AND NOT EXISTS(SELECT 1 FROM aggregation_tasks other WHERE other.tenant_id=t.tenant_id AND other.application_id=t.application_id AND other.status IN ('queued','running') AND other.id<>t.id) ORDER BY created_at,id LIMIT 1",
          [tenant],
        );
        if (!row) return;
        await m.findOne(Application, {
          where: { tenantId: tenant, id: row.application_id },
          lock: { mode: 'pessimistic_write' },
        });
        [row] = await m.query(
          "SELECT * FROM aggregation_tasks WHERE tenant_id=$1 AND id=$2 AND status IN ('queued','failed') AND attempts<3 AND next_attempt_at<=now() FOR UPDATE",
          [tenant, row.id],
        );
        if (!row) return;
        const [pending] = await m.query(
          "SELECT id FROM aggregation_tasks WHERE tenant_id=$1 AND application_id=$2 AND status IN ('queued','running') AND id<>$3",
          [tenant, row.application_id, row.id],
        );
        if (pending) return;
        const [claimed] = await m.query(
          "UPDATE aggregation_tasks SET status='running',attempts=attempts+1,lease_until=now()+interval '120 minutes',error=NULL WHERE tenant_id=$1 AND id=$2 RETURNING version",
          [tenant, row.id],
        );
        return { ...row, attempts: row.attempts + 1, version: claimed[0].version };
      });
      if (!task) return;
      await requestAttribution.run(
        { tenantId: tenant, userId: task.actor, impersonatorId: task.impersonator_id ?? undefined },
        async () => {
          try {
            const result = await this.applications.aggregate(
              tenant,
              task.actor,
              task.application_id,
              task.csv ?? undefined,
              task.id,
              task.version,
            );
            await this.run(tenant, task.actor, (m) =>
              m.query(
                "UPDATE aggregation_tasks SET status='succeeded',csv=NULL,lease_until=NULL,finished_at=now(),run_id=$3,error=NULL WHERE tenant_id=$1 AND id=$2 AND status='running' AND version=$4",
                [tenant, task.id, result.id, task.version + 1],
              ),
            );
          } catch {
            await this.run(tenant, task.actor, (m) =>
              m.query(
                "UPDATE aggregation_tasks SET status='failed',lease_until=NULL,error='Aggregation failed; inspect the application run details. Retry after resolving configuration or connectivity issues.',next_attempt_at=now()+interval '1 minute',finished_at=now() WHERE tenant_id=$1 AND id=$2 AND status='running' AND version IN ($3,$3+1)",
                [tenant, task.id, task.version],
              ),
            );
          }
        },
      );
    } finally {
      if (locked)
        await runner
          .query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [
            `aggregation-tasks:${tenant}`,
          ])
          .catch(() => undefined);
      await runner.release();
    }
  }
}
