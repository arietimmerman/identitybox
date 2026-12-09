import { Column, Entity } from 'typeorm';
import type { RecordedProvisioningOrigin } from './provisioning-origin';
import { TenantEntity } from '../../platform/database/tenant.entity';

@Entity('provisioning_operations')
export class ProvisioningOperation extends TenantEntity {
  @Column({ default: false }) inherited!: boolean;
  @Column({ type: 'jsonb' }) origin!: RecordedProvisioningOrigin;
  @Column({ name: 'certification_item_id', type: 'uuid', nullable: true }) certificationItemId!:
    | string
    | null;
  @Column({ name: 'request_item_id', type: 'uuid', nullable: true }) requestItemId!: string | null;
  @Column({ type: 'text', default: 'unverified' }) fulfillment!: string;
  @Column({ name: 'verified_at', type: 'timestamptz', nullable: true }) verifiedAt!: Date | null;
  @Column({ name: 'attested_at', type: 'timestamptz', nullable: true }) attestedAt!: Date | null;
  @Column({ name: 'attested_by', type: 'text', nullable: true }) attestedBy!: string | null;
  @Column({ name: 'attestation', type: 'text', nullable: true }) attestation!: string | null;
  @Column({ name: 'owner_identity_id', type: 'uuid', nullable: true }) ownerIdentityId!:
    | string
    | null;
  @Column({ name: 'owner_workgroup_id', type: 'uuid', nullable: true }) ownerWorkgroupId!:
    | string
    | null;
  @Column({ name: 'application_id', type: 'uuid' }) applicationId!: string;
  @Column({ name: 'identity_id', type: 'uuid', nullable: true }) identityId!: string | null;
  @Column({ name: 'account_id', type: 'uuid', nullable: true }) accountId!: string | null;
  @Column({ type: 'text' }) action!:
    | 'reconcile'
    | 'create'
    | 'update'
    | 'enable'
    | 'disable'
    | 'delete'
    | 'assign'
    | 'unassign';
  @Column({ type: 'text', default: 'queued' }) status!:
    | 'queued'
    | 'running'
    | 'succeeded'
    | 'failed';
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" }) payload!: Record<string, unknown>;
  @Column({ type: 'text', nullable: true }) error!: string | null;
  @Column({ type: 'integer', default: 0 }) attempts!: number;
  @Column({ name: 'next_attempt_at', type: 'timestamptz', default: () => 'now()' })
  nextAttemptAt!: Date;
  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true }) finishedAt!: Date | null;
}
