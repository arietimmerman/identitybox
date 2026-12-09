import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

@Entity('tenants')
export class Tenant {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ length: 120 }) name!: string;
  @Column({ default: 'production' }) mode!: 'production' | 'sandbox' | 'demo';
  @Column({ name: 'credential_provider_links', type: 'jsonb', nullable: true })
  credentialProviderLinks!: Record<string, string> | null;
  @Column({ default: 'ready' }) lifecycle!: 'copying' | 'ready' | 'deleting';
  @Column({ name: 'source_tenant_id', type: 'uuid', nullable: true }) sourceTenantId!:
    | string
    | null;
  @Column({ name: 'snapshot_at', type: 'timestamptz', nullable: true }) snapshotAt!: Date | null;
  @Column({ name: 'promoted_at', type: 'timestamptz', nullable: true }) promotedAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

// Extend this for every future tenant-owned domain model.
export abstract class TenantEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}
