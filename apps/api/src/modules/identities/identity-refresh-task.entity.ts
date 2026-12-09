import { Column, Entity } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';
import type { RefreshRule } from '../applications/connectors/config';

@Entity('identity_refresh_tasks')
export class IdentityRefreshTask extends TenantEntity {
  @Column({ default: false }) inherited!: boolean;
  @Column({ name: 'requested_by', type: 'text', select: false }) requestedBy!: string;
  @Column({ name: 'lease_token', type: 'uuid', nullable: true, select: false }) leaseToken!:
    | string
    | null;
  @Column({ name: 'lease_expires_at', type: 'timestamptz', nullable: true, select: false })
  leaseExpiresAt!: Date | null;
  @Column({ name: 'identity_type', type: 'text' }) identityType!: string;
  @Column({ name: 'plan_version', type: 'integer', default: 0 }) planVersion!: number;
  @Column({ name: 'plan_rules', type: 'jsonb', default: () => "'[]'::jsonb" })
  planRules!: RefreshRule[];
  @Column({ type: 'text', default: 'queued' }) status!:
    | 'queued'
    | 'running'
    | 'succeeded'
    | 'failed';
  @Column({ name: 'total_count', type: 'integer', default: 0 }) totalCount!: number;
  @Column({ name: 'processed_count', type: 'integer', default: 0 }) processedCount!: number;
  @Column({ name: 'last_identity_id', type: 'uuid', nullable: true }) lastIdentityId!:
    | string
    | null;
  @Column({ type: 'text', nullable: true }) error!: string | null;
  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true }) finishedAt!: Date | null;
}
