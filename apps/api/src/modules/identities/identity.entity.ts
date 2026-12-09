import { Column, Entity } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';
import { AttributeValues } from './identity.types';

// Relationships use explicit IDs. The migration enforces tenant-scoped foreign keys.

@Entity('identities')
export class Identity extends TenantEntity {
  @Column({ name: 'owner_identity_id', type: 'uuid', nullable: true }) ownerIdentityId!:
    | string
    | null;
  @Column({ name: 'owner_workgroup_id', type: 'uuid', nullable: true }) ownerWorkgroupId!:
    | string
    | null;
  @Column({ name: 'display_name', type: 'text' }) displayName!: string;
  @Column({ name: 'email', type: 'text', nullable: true }) email!: string | null;
  @Column({ name: 'kind', type: 'text', default: 'human' }) kind!: string;
  @Column({ name: 'status', type: 'text', default: 'active' }) status!: string;
  @Column({ name: 'manager_id', type: 'uuid', nullable: true }) managerId!: string | null;
  @Column({ name: 'source', type: 'text', nullable: true }) source!: string | null;
  @Column({ name: 'source_account_type', type: 'text', default: 'user' })
  sourceAccountType!: string;
  @Column({ name: 'external_id', type: 'text', nullable: true }) externalId!: string | null;
  @Column({ name: 'attributes', type: 'jsonb', default: () => "'{}'::jsonb" })
  attributes!: AttributeValues;
}
