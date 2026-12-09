import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { logError } from '../../platform/observability/error-logging';
import { governanceMetricsSql } from './governance-metrics.query';

@Injectable()
export class GovernanceMetrics {
  constructor(
    private readonly context: TenantContext,
    private readonly source: DataSource,
  ) {}
  async drain() {
    const tenants: { tenant_id: string }[] = await this.source.query(
      'SELECT * FROM due_governance_metric_tenants()',
    );
    for (const { tenant_id: tenant } of tenants) {
      try {
        await this.context.run(
          tenant,
          undefined,
          async (m) => {
            const [lock] = await m.query(
              'SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',
              [`governance-metrics:${tenant}`],
            );
            if (!lock.locked) return;
            const [state] = await m.query(
              'SELECT next_attempt_at>now() AS waiting FROM governance_metric_collection WHERE tenant_id=$1',
              [tenant],
            );
            if (state?.waiting) return;
            await m.query("SET LOCAL statement_timeout = '5min'");
            // The INSERT and all counts share a single statement snapshot.
            await m.query(
              `INSERT INTO governance_metric_snapshots(tenant_id,metrics)
            SELECT $1,to_jsonb(counts) FROM (${governanceMetricsSql}) counts`,
              [tenant],
            );
            await m.query(
              `INSERT INTO governance_metric_collection(tenant_id,next_attempt_at,last_success_at,last_error)
            VALUES($1,now()+interval '1 hour',now(),NULL) ON CONFLICT(tenant_id) DO UPDATE
            SET next_attempt_at=EXCLUDED.next_attempt_at,last_success_at=EXCLUDED.last_success_at,last_error=NULL`,
              [tenant],
            );
          },
          'system:governance-metrics',
        );
      } catch (error) {
        logError(error, { event: 'governance-metrics.error' });
        await this.context.run(
          tenant,
          undefined,
          (m) =>
            m.query(
              `
          INSERT INTO governance_metric_collection(tenant_id,next_attempt_at,last_error)
          VALUES($1,now()+interval '5 minutes','Metric collection failed; the worker will retry.')
          ON CONFLICT(tenant_id) DO UPDATE SET next_attempt_at=EXCLUDED.next_attempt_at,last_error=EXCLUDED.last_error`,
              [tenant],
            ),
          'system:governance-metrics',
        );
      }
    }
  }
}
