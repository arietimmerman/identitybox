import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { logError } from '../../platform/observability/error-logging';
import { IdentityConfiguration } from './identity-configuration.service';
import { IdentityRefreshTask } from './identity-refresh-task.entity';

export type Claim = {
  tenant_id: string;
  id: string;
  identity_type: string;
  requested_by: string;
  lease_token: string;
};

@Injectable()
export class IdentityRefreshWorker implements OnModuleDestroy {
  private active?: Promise<void>;
  private stopped = false;
  constructor(
    private readonly source: DataSource,
    private readonly identities: IdentityConfiguration,
  ) {}

  async onModuleDestroy() {
    this.stopped = true;
    await this.active;
  }

  drain(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    // No in-memory task backlog, and at most two batches resident in each worker process.
    this.active ??= Promise.all([this.consume(), this.consume()])
      .then(() => undefined)
      .finally(() => {
        this.active = undefined;
      });
    return this.active;
  }

  private async consume() {
    for (let batch = 0; batch < 100 && !this.stopped; batch++) {
      let claim: Claim | undefined;
      try {
        [claim] = await this.source.query('SELECT * FROM claim_identity_refresh_batch()');
        if (!claim) return;
        await this.process(claim);
      } catch (error) {
        logError(error, { event: 'identity-refresh.worker.error', taskId: claim?.id });
        // A database outage must not cause a tight retry loop. Expired leases are reclaimed.
        return;
      }
    }
  }

  private async process(claim: Claim) {
    const {
      tenant_id: tenant,
      requested_by: actor,
      identity_type: key,
      id,
      lease_token: leaseToken,
    } = claim;
    let heartbeat: Promise<unknown> | undefined;
    const timer = setInterval(() => {
      if (heartbeat) return;
      heartbeat = this.identities
        .run(tenant, actor, (m) =>
          m.update(
            IdentityRefreshTask,
            { tenantId: tenant, id, status: 'running', leaseToken },
            { leaseExpiresAt: () => "clock_timestamp() + interval '5 minutes'" },
          ),
        )
        .catch((error) => {
          logError(error, { event: 'identity-refresh.heartbeat.error', taskId: id });
        })
        .finally(() => {
          heartbeat = undefined;
        });
    }, 30000);
    timer.unref();
    try {
      await this.identities.processRefreshBatch(tenant, actor, key, id, leaseToken);
    } finally {
      clearInterval(timer);
      await heartbeat;
    }
  }
}
