import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { tryLockGovernance } from '../../platform/database/governance-lock';
import { logError } from '../../platform/observability/error-logging';
import { Role } from './role.entity';
import { Roles } from './roles.service';

export type Task = { tenant_id: string; role_id: string };

@Injectable()
export class RoleAssignmentWorker implements OnModuleDestroy {
  private active?: Promise<void>;
  private stopped = false;
  constructor(
    private readonly source: DataSource,
    private readonly roles: Roles,
  ) {}
  async onModuleDestroy() {
    this.stopped = true;
    await this.active;
  }
  drain(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.active ??= this.consume()
      .catch((error) => {
        logError(error, { event: 'role-assignment.worker.error' });
      })
      .finally(() => {
        this.active = undefined;
      });
    return this.active;
  }
  private async consume() {
    const tasks: Task[] = await this.source.query('SELECT * FROM due_role_assignment_tasks()');
    for (const task of tasks) {
      if (this.stopped) return;
      try {
        await this.roles.run(task.tenant_id, 'system:role-rule', async (m) => {
          if (!(await tryLockGovernance(m, task.tenant_id))) return;
          // The lock and assignment changes share a transaction. Crashes roll back
          // both; concurrent workers skip the lock. New changes enqueue again.
          const [pending] = await m.query(
            `SELECT role_id FROM role_assignment_tasks
            WHERE tenant_id=$1 AND role_id=$2 AND next_attempt_at<=now() FOR UPDATE SKIP LOCKED`,
            [task.tenant_id, task.role_id],
          );
          if (!pending) return;
          const role = await m.findOneBy(Role, { tenantId: task.tenant_id, id: task.role_id });
          if (role) await this.roles.reconcile(m, task.tenant_id, role);
          await m.query('DELETE FROM role_assignment_tasks WHERE tenant_id=$1 AND role_id=$2', [
            task.tenant_id,
            task.role_id,
          ]);
        });
      } catch (error) {
        logError(error, { event: 'role-assignment.task.error', roleId: task.role_id });
        await this.roles.run(task.tenant_id, 'system:role-rule', (m) =>
          m.query(
            `UPDATE role_assignment_tasks
          SET attempts=attempts+1, next_attempt_at=now()+interval '1 minute',
          last_error='Role assignment evaluation failed; background worker will retry.'
          WHERE tenant_id=$1 AND role_id=$2`,
            [task.tenant_id, task.role_id],
          ),
        );
      }
    }
  }
}
