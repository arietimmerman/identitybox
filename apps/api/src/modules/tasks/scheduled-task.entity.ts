import { Column, Entity } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';

@Entity('scheduled_tasks')
export class ScheduledTask extends TenantEntity {
  @Column({ type: 'text' }) kind!: 'identity_refresh' | 'aggregation' | 'duty_scan';
  @Column({ name: 'identity_type', type: 'text', nullable: true }) identityType!: string | null;
  @Column({ name: 'application_id', type: 'uuid', nullable: true }) applicationId!: string | null;
  @Column({ name: 'interval_minutes', type: 'integer' }) intervalMinutes!: number;
  @Column({ type: 'boolean', default: true }) enabled!: boolean;
  @Column({ name: 'next_run_at', type: 'timestamptz', nullable: true }) nextRunAt!: Date | null;
  @Column({ name: 'last_run_at', type: 'timestamptz', nullable: true }) lastRunAt!: Date | null;
  @Column({ name: 'last_error', type: 'text', nullable: true }) lastError!: string | null;
}
