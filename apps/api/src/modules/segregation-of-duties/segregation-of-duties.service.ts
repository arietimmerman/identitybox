import { checkVersion } from '../../platform/database/record-validation';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { logError } from '../../platform/observability/error-logging';
import { DataSource, EntityManager } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { DutyPolicyBody, DutyTarget } from './segregation-of-duties.dto';
import {
  DutyConflict,
  dutyEvaluationSql,
  validateDutyPolicy,
} from './segregation-of-duties.policy';
@Injectable()
export class SegregationOfDuties {
  constructor(
    private readonly context: TenantContext,
    private readonly source: DataSource,
  ) {}
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  async evaluate(
    m: EntityManager,
    tenant: string,
    ids: string[],
    targets: DutyTarget[] = [],
    pending = false,
  ): Promise<DutyConflict[]> {
    return m.query(dutyEvaluationSql, [tenant, ids, JSON.stringify(targets), pending]);
  }
  async assertRequest(m: EntityManager, tenant: string, identityId: string, targets: DutyTarget[]) {
    // All request submissions and final grants for a subject serialize, including
    // requests with immediate approval. Re-read access after acquiring the lock.
    await m.query('SELECT id FROM identities WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [
      tenant,
      identityId,
    ]);
    const conflicts = await this.evaluate(m, tenant, [identityId], targets, true);
    if (conflicts.length)
      throw new ConflictException(
        `Segregation of duties conflict: ${conflicts.map((c) => c.policy_name).join(', ')}`,
      );
  }
  async list(tenant: string, actor: string, query: Record<string, string>) {
    const page = this.page(query);
    return this.run(tenant, actor, async (m) => {
      const rows = await m.query(
        `SELECT p.*,COALESCE((SELECT jsonb_agg(jsonb_build_object('side',t.side,'targetType',CASE WHEN t.role_id IS NULL THEN 'authorization' ELSE 'role' END,'targetId',COALESCE(t.role_id,t.authorization_id),'name',COALESCE(r.name,a.name),'application',app.name)) FROM duty_policy_targets t LEFT JOIN roles r ON r.tenant_id=t.tenant_id AND r.id=t.role_id LEFT JOIN authorizations a ON a.tenant_id=t.tenant_id AND a.id=t.authorization_id LEFT JOIN applications app ON app.tenant_id=a.tenant_id AND app.id=a.application_id WHERE t.tenant_id=p.tenant_id AND t.policy_id=p.id),'[]') AS targets FROM duty_policies p WHERE p.tenant_id=$1 AND p.name ILIKE $2 ORDER BY p.name,p.id LIMIT 51 OFFSET $3`,
        [tenant, '%' + (query.search ?? '').slice(0, 120) + '%', page * 50],
      );
      return { items: rows.slice(0, 50), hasMore: rows.length > 50 };
    });
  }
  page(query: Record<string, string>) {
    const page = Number(query.page ?? 0);
    if (!Number.isSafeInteger(page) || page < 0 || page > 100000)
      throw new BadRequestException('Invalid page');
    return page;
  }
  async save(tenant: string, actor: string, body: DutyPolicyBody, id?: string) {
    validateDutyPolicy(body);
    return this.run(tenant, actor, async (m) => {
      if (id) {
        const [current] = await m.query(
          'SELECT * FROM duty_policies WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
          [tenant, id],
        );
        if (!current) throw new NotFoundException('Policy not found');
        checkVersion(current, body.version, 'Policy');
      }
      for (const target of [...body.left, ...body.right]) {
        const rows = await m.query(
          `SELECT id FROM ${target.targetType === 'role' ? 'roles' : 'authorizations'} WHERE tenant_id=$1 AND id=$2`,
          [tenant, target.targetId],
        );
        if (!rows.length) throw new BadRequestException('Access item not found');
      }
      const [policy] = id
        ? await m.query(
            'WITH saved AS (UPDATE duty_policies SET name=$3,description=$4,active=$5,version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *) SELECT * FROM saved',
            [tenant, id, body.name.trim(), body.description, body.active],
          )
        : await m.query(
            'INSERT INTO duty_policies(tenant_id,name,description,active) VALUES($1,$2,$3,$4) RETURNING *',
            [tenant, body.name.trim(), body.description, body.active],
          );
      await m.query('DELETE FROM duty_policy_targets WHERE tenant_id=$1 AND policy_id=$2', [
        tenant,
        policy.id,
      ]);
      for (const side of ['left', 'right'] as const)
        for (const target of body[side])
          await m.query(
            'INSERT INTO duty_policy_targets(tenant_id,policy_id,side,role_id,authorization_id) VALUES($1,$2,$3,$4,$5)',
            [
              tenant,
              policy.id,
              side,
              target.targetType === 'role' ? target.targetId : null,
              target.targetType === 'authorization' ? target.targetId : null,
            ],
          );
      return policy;
    });
  }
  async queueScan(tenant: string, actor: string) {
    return this.run(tenant, actor, async (m) => {
      await m.query(
        "INSERT INTO duty_scans(tenant_id) VALUES($1) ON CONFLICT(tenant_id) WHERE status<>'succeeded' DO NOTHING",
        [tenant],
      );
      return (
        await m.query("SELECT * FROM duty_scans WHERE tenant_id=$1 AND status<>'succeeded'", [
          tenant,
        ])
      )[0];
    });
  }
  async findings(tenant: string, actor: string, query: Record<string, string>) {
    const page = this.page(query);
    return this.run(tenant, actor, async (m) => {
      const [scan] = await m.query(
        'SELECT * FROM duty_scans WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 1',
        [tenant],
      );
      if (!scan) return { scan: null, items: [], hasMore: false };
      const rows = await m.query(
        'SELECT v.*,i.display_name FROM duty_violations v JOIN identities i ON i.tenant_id=v.tenant_id AND i.id=v.identity_id WHERE v.tenant_id=$1 AND v.scan_id=$2 ORDER BY v.id LIMIT 51 OFFSET $3',
        [tenant, scan.id, page * 50],
      );
      return { scan, items: rows.slice(0, 50), hasMore: rows.length > 50 };
    });
  }
  async drain() {
    const tasks: { tenant_id: string; id: string }[] = await this.source.query(
      'SELECT * FROM due_duty_scans()',
    );
    for (const task of tasks) {
      try {
        await this.run(task.tenant_id, 'system:duty-scan', async (m) => {
          const [scan] = await m.query(
            "SELECT * FROM duty_scans WHERE tenant_id=$1 AND id=$2 AND status<>'succeeded' AND next_attempt_at<=now() FOR UPDATE SKIP LOCKED",
            [task.tenant_id, task.id],
          );
          if (!scan) return;
          const subjects = await m.query(
            'SELECT id FROM identities WHERE tenant_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT 200',
            [task.tenant_id, scan.cursor],
          );
          const conflicts = subjects.length
            ? await this.evaluate(
                m,
                task.tenant_id,
                subjects.map((s: { id: string }) => s.id),
              )
            : [];
          for (const c of conflicts)
            await m.query(
              'INSERT INTO duty_violations(tenant_id,scan_id,policy_id,policy_name,identity_id,evidence) VALUES($1,$2,$3,$4,$5,$6)',
              [
                task.tenant_id,
                task.id,
                c.policy_id,
                c.policy_name,
                c.identity_id,
                JSON.stringify(c.evidence),
              ],
            );
          await m.query(
            "UPDATE duty_scans SET status=$3,cursor=$4,processed_count=processed_count+$5,violation_count=violation_count+$6,finished_at=CASE WHEN $3='succeeded' THEN now() ELSE NULL END,updated_at=now(),last_error=NULL,attempts=0,next_attempt_at=now() WHERE tenant_id=$1 AND id=$2",
            [
              task.tenant_id,
              task.id,
              subjects.length < 200 ? 'succeeded' : 'running',
              subjects.at(-1)?.id ?? scan.cursor,
              subjects.length,
              conflicts.length,
            ],
          );
        });
      } catch (error) {
        logError(error, { event: 'duty-scan.error', scanId: task.id });
        await this.run(task.tenant_id, 'system:duty-scan', (m) =>
          m.query(
            "UPDATE duty_scans SET attempts=attempts+1,next_attempt_at=now()+interval '1 minute',last_error='Evaluation failed; the worker will retry. Check worker logs.' WHERE tenant_id=$1 AND id=$2",
            [task.tenant_id, task.id],
          ),
        );
      }
    }
  }
}
