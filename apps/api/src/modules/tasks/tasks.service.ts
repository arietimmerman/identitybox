import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { Application } from '../applications/application.entity';
import { Applications } from '../applications/applications.service';
import { IdentityType } from '../identities/identity-configuration.entities';
import { IdentityConfiguration } from '../identities/identity-configuration.service';
import { IdentityRefreshTask } from '../identities/identity-refresh-task.entity';
import { SegregationOfDuties } from '../segregation-of-duties/segregation-of-duties.service';
import { AggregationTasks, aggregationCapability } from './aggregation-tasks.service';
import { ScheduledTask } from './scheduled-task.entity';
import { ScheduleBody } from './tasks.dto';

@Injectable()
export class Tasks {
  constructor(
    private readonly context: TenantContext,
    private readonly applications: Applications,
    private readonly identities: IdentityConfiguration,
    private readonly source: DataSource,
    private readonly duties: SegregationOfDuties,
    private readonly aggregationTasks: AggregationTasks,
  ) {}
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  async list(tenant: string, actor: string) {
    return this.run(tenant, actor, async (m) => {
      const schedules = await m.find(ScheduledTask, {
        where: { tenantId: tenant },
        order: { createdAt: 'ASC' },
      });
      const apps = await m.find(Application, {
        where: { tenantId: tenant },
        select: ['id', 'name', 'connectorType', 'connectorConfig', 'status'],
      });
      const types = await m.find(IdentityType, { where: { tenantId: tenant } });
      const refreshes = await m.find(IdentityRefreshTask, {
        where: { tenantId: tenant },
        select: [
          'id',
          'identityType',
          'inherited',
          'status',
          'totalCount',
          'processedCount',
          'error',
          'createdAt',
          'finishedAt',
        ],
        order: { createdAt: 'DESC' },
        take: 100,
      });
      return {
        aggregationTasks: await m.query(
          `SELECT t.id,t.inherited,t.application_id,t.status,t.attempts,t.error,t.run_id,t.created_at,t.finished_at,t.next_attempt_at,
          r.account_count,r.authorization_count,r.membership_count,r.error AS run_error
          FROM aggregation_tasks t LEFT JOIN aggregation_runs r ON r.tenant_id=t.tenant_id AND r.id=t.run_id
          WHERE t.tenant_id=$1 ORDER BY t.created_at DESC,t.id DESC LIMIT 100`,
          [tenant],
        ),
        dutyScans: await m.query(
          'SELECT * FROM duty_scans WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100',
          [tenant],
        ),
        schedules: schedules.map((item) => ({
          ...item,
          name:
            item.kind === 'duty_scan'
              ? 'Segregation of duties evaluation'
              : item.kind === 'aggregation'
                ? (apps.find((app) => app.id === item.applicationId)?.name ?? 'Unknown application')
                : `${types.find((type) => type.key === item.identityType)?.displayName ?? item.identityType} identity refresh`,
        })),
        refreshes: refreshes.map((task) => ({
          ...task,
          identityTypeName:
            types.find((type) => type.key === task.identityType)?.displayName ?? task.identityType,
        })),
        applications: apps.map((app) => ({
          id: app.id,
          name: app.name,
          connectorType: app.connectorType,
          canAggregate: aggregationCapability(app),
          status: app.status,
        })),
        identityTypes: types.map((type) => ({ key: type.key, displayName: type.displayName })),
      };
    });
  }
  async save(tenant: string, actor: string, body: ScheduleBody) {
    return this.run(tenant, actor, async (m) => {
      if (body.kind === 'aggregation') {
        if (!body.applicationId || body.identityType)
          throw new BadRequestException('Choose an application for aggregation');
        const app = await m.findOneBy(Application, { tenantId: tenant, id: body.applicationId });
        if (!app) throw new BadRequestException('Application not found');
        if (body.enabled && (app.status !== 'active' || !aggregationCapability(app)))
          throw new BadRequestException(
            'Activate and configure aggregation before enabling its schedule',
          );
        if (body.enabled && app.connectorType === 'csv')
          throw new BadRequestException(
            'CSV aggregation cannot run on a schedule because it requires an uploaded file',
          );
      } else if (body.kind === 'duty_scan') {
        if (body.identityType || body.applicationId)
          throw new BadRequestException('Duty scans cover all identities');
      } else {
        if (!body.identityType || body.applicationId)
          throw new BadRequestException('Choose an identity type for refresh');
        if (!(await m.existsBy(IdentityType, { tenantId: tenant, key: body.identityType })))
          throw new BadRequestException('Identity type not found');
      }
      let schedule = body.id
        ? await m.findOne(ScheduledTask, {
            where: { tenantId: tenant, id: body.id },
            lock: { mode: 'pessimistic_write' },
          })
        : null;
      if (body.id && !schedule) throw new BadRequestException('Schedule not found');
      if (schedule && body.version !== schedule.version)
        throw new ConflictException('Schedule changed; reload before saving');
      schedule ??= m.create(ScheduledTask, { tenantId: tenant, kind: body.kind });
      Object.assign(schedule, {
        kind: body.kind,
        applicationId: body.kind === 'aggregation' ? body.applicationId! : null,
        identityType: body.kind === 'identity_refresh' ? body.identityType! : null,
        intervalMinutes: body.intervalMinutes,
        enabled: body.enabled,
        nextRunAt: body.enabled ? new Date(Date.now() + body.intervalMinutes * 60000) : null,
      });
      return m.save(ScheduledTask, schedule);
    });
  }
  async runScheduledTask(tenant: string, id: string) {
    const actor = 'system:scheduled-task';
    try {
      const enabled = await this.run(tenant, actor, (m) =>
        m.existsBy(ScheduledTask, { tenantId: tenant, id, enabled: true }),
      );
      if (enabled) await this.runSchedule(tenant, actor, id, undefined, true);
    } catch (error) {
      await this.run(tenant, actor, (m) =>
        m.update(
          ScheduledTask,
          { tenantId: tenant, id },
          {
            lastError:
              'Scheduled task failed; the background runner will retry. Inspect recent runs and worker logs.',
          },
        ),
      );
      throw error;
    }
  }
  async runSchedule(tenant: string, actor: string, id: string, csv?: string, scheduled = false) {
    const schedule = await this.run(tenant, actor, async (m) => {
      const item = await m.findOneBy(ScheduledTask, { tenantId: tenant, id });
      if (!item) throw new BadRequestException('Schedule not found');
      item.lastRunAt = new Date();
      item.lastError = null;
      if (item.enabled && !scheduled)
        item.nextRunAt = new Date(Date.now() + item.intervalMinutes * 60000);
      await m.save(ScheduledTask, item);
      return item;
    });
    if (schedule.kind === 'duty_scan') return this.duties.queueScan(tenant, actor);
    if (schedule.kind === 'aggregation') {
      return this.aggregationTasks.queue(tenant, actor, schedule.applicationId!, csv);
    }
    const task = await this.identities.createRefreshTask(tenant, actor, schedule.identityType!);
    return this.identities.runRefreshTask(tenant, actor, schedule.identityType!, task.id);
  }
}
