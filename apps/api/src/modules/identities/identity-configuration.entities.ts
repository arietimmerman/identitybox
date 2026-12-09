import { Column, Entity } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';
import type { AttributeMapping, RefreshRule } from '../applications/connectors/config';
import { IdentityAttributeType } from './identity.types';

@Entity('identity_types')
export class IdentityType extends TenantEntity {
  @Column({ type: 'text', default: 'person' }) category!:
    | 'person'
    | 'workload'
    | 'device'
    | 'other';
  @Column({ name: 'require_owner', type: 'boolean', default: false }) requireOwner!: boolean;
  @Column({ type: 'text' }) key!: string;
  @Column({ name: 'display_name', type: 'text' }) displayName!: string;
  @Column({ type: 'text', nullable: true }) description!: string | null;
  @Column({ type: 'jsonb', default: () => `'["active","inactive","archived"]'::jsonb` })
  statuses!: string[];
}

@Entity('identity_attribute_mappings')
export class IdentityAttributeMapping extends TenantEntity {
  @Column({ name: 'identity_type', type: 'text' }) identityType!: string;
  @Column({ name: 'application_id', type: 'uuid' }) applicationId!: string;
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" }) rules!: AttributeMapping[];
}

@Entity('identity_attribute_refresh_plans')
export class IdentityAttributeRefreshPlan extends TenantEntity {
  @Column({ name: 'identity_type', type: 'text' }) identityType!: string;
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" }) rules!: RefreshRule[];
}

// Definitions describe customer-managed keys inside Identity.attributes, not SQL columns.
@Entity('identity_attribute_definitions')
export class IdentityAttributeDefinition extends TenantEntity {
  @Column({ name: 'identity_type', type: 'text', default: 'human' }) identityType!: string;
  @Column({ type: 'text' }) key!: string;
  @Column({ name: 'display_name', type: 'text' }) displayName!: string;
  @Column({ type: 'text', nullable: true }) description!: string | null;
  @Column({ name: 'data_type', type: 'text' }) dataType!: IdentityAttributeType;
  @Column({ type: 'boolean', default: false }) required!: boolean;
  @Column({ name: 'multi_valued', type: 'boolean', default: false }) multiValued!: boolean;
  @Column({ type: 'boolean', default: false }) hidden!: boolean;
  @Column({ type: 'text', nullable: true }) section!: string | null;
}
