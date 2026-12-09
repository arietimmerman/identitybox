import { Column } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';

export abstract class AccessAssignment extends TenantEntity {
  @Column({ name: 'identity_id', type: 'uuid' }) identityId!: string;
  @Column({ type: 'text', default: 'active' }) status!: 'active' | 'revoked';
  @Column({ type: 'text' }) source!: string;
  @Column({ type: 'text', nullable: true }) reason!: string | null;
  @Column({ name: 'valid_from', type: 'timestamptz', default: () => 'now()' }) validFrom!: Date;
  @Column({ name: 'valid_until', type: 'timestamptz', nullable: true }) validUntil!: Date | null;
}
