import { BadGatewayException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { InventoryBatch, SourceAccount } from './connectors/connector.types';

export const INVENTORY_BATCH_SIZE = 1000;
type Transaction = <T>(work: (manager: EntityManager) => Promise<T>) => Promise<T>;

/** A run is a staging generation. Nothing here changes the published inventory. */
export class InventoryStage {
  constructor(
    readonly tenant: string,
    readonly runId: string,
    private readonly transaction: Transaction,
  ) {}

  async write(batch: InventoryBatch) {
    for (const kind of ['accounts', 'authorizations', 'memberships'] as const) {
      if (!Array.isArray(batch[kind]) || batch[kind].length > INVENTORY_BATCH_SIZE)
        throw new BadGatewayException(
          'Inventory batches must contain at most 1,000 records per collection',
        );
      if (!batch[kind].length) continue;
      await this.transaction(async (m) => {
        const countColumn = {
          accounts: 'account_count',
          authorizations: 'authorization_count',
          memberships: 'membership_count',
        }[kind];
        const [, updated] = await m.query(
          `WITH inserted AS (
            INSERT INTO aggregation_stage(tenant_id,run_id,kind,payload)
            SELECT $1,$2,$3,value FROM jsonb_array_elements($4::jsonb) RETURNING 1
          ) UPDATE aggregation_runs SET ${countColumn}=${countColumn}+(SELECT count(*)::int FROM inserted)
          WHERE tenant_id=$1 AND id=$2 AND status='running' RETURNING id`,
          [this.tenant, this.runId, kind, JSON.stringify(batch[kind])],
        );
        if (updated !== 1)
          throw new BadGatewayException('Aggregation generation is no longer active');
      });
    }
  }

  async *accounts(manager?: EntityManager): AsyncGenerator<SourceAccount[]> {
    let after = '0';
    for (;;) {
      const read = (m: EntityManager) =>
        m.query(
          `WITH page AS (SELECT sequence,payload FROM aggregation_stage WHERE tenant_id=$1 AND run_id=$2 AND kind='accounts' AND sequence>$3::bigint ORDER BY sequence LIMIT 1000), bounded AS (SELECT *,sum(octet_length(payload::text)) OVER(ORDER BY sequence) AS bytes,row_number() OVER(ORDER BY sequence) AS row FROM page) SELECT sequence,payload FROM bounded WHERE bytes<=4194304 OR row=1 ORDER BY sequence`,
          [this.tenant, this.runId, after],
        );
      const rows: { sequence: string; payload: SourceAccount }[] = manager
        ? await read(manager)
        : await this.transaction(read);
      if (!rows.length) return;
      yield rows.map((row) => row.payload);
      after = rows[rows.length - 1].sequence;
    }
  }

  async counts(
    m: EntityManager,
  ): Promise<{ accounts: number; authorizations: number; memberships: number }> {
    const rows: { kind: keyof InventoryBatch; count: number }[] = await m.query(
      `SELECT kind,count(*)::int AS count
      FROM aggregation_stage WHERE tenant_id=$1 AND run_id=$2 GROUP BY kind`,
      [this.tenant, this.runId],
    );
    return Object.assign(
      { accounts: 0, authorizations: 0, memberships: 0 },
      Object.fromEntries(rows.map((r) => [r.kind, r.count])),
    );
  }
}
