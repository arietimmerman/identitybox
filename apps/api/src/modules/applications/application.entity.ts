import { Column, Entity } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';
import { AttributeValues } from '../identities/identity.types';
import type { AuthoritativeSourceConfig } from './authoritative-source.types';
import type { ConnectorType } from './connectors/config';
import type { CorrelationConfig } from './correlation.types';

@Entity('applications')
export class Application extends TenantEntity {
  @Column({ name: 'account_schema', type: 'jsonb', default: () => "'[]'::jsonb" })
  accountSchema!: import('../../contracts/account-schema').AccountSchema;
  @Column({ name: 'authoritative_source', type: 'jsonb', nullable: true })
  authoritativeSource!: AuthoritativeSourceConfig | null;
  @Column({
    name: 'correlation_config',
    type: 'jsonb',
    default: () => '\'{"mode":"disabled"}\'::jsonb',
  })
  correlationConfig!: CorrelationConfig;
  @Column({ name: 'connector_type', type: 'text', nullable: true })
  connectorType!: ConnectorType | null;
  @Column({ name: 'connector_config', type: 'jsonb', default: () => "'{}'::jsonb" })
  connectorConfig!: import('./connectors/config').ConnectorConfig;
  @Column({ name: 'missing_account_action', type: 'text', default: 'delete' })
  missingAccountAction!: 'keep' | 'disable' | 'delete';
  @Column({ name: 'missing_account_threshold_percent', type: 'integer', nullable: true })
  missingAccountThresholdPercent!: number | null;
  @Column({
    name: 'provisioning_policy',
    type: 'jsonb',
    default: () =>
      `'{"defaultAccountType":"user","accountPolicies":[],"lifecyclePolicies":[],"attributeSyncPolicies":[]}'::jsonb`,
  })
  provisioningPolicy!: import('../../contracts/provisioning-policies').PolicyConfiguration;

  @Column({ name: 'name', type: 'text' }) name!: string;
  @Column({ name: 'description', type: 'text', nullable: true }) description!: string | null;
  @Column({ name: 'status', type: 'text', default: 'active' }) status!:
    | 'active'
    | 'inactive'
    | 'archived';
  @Column({ name: 'owner_identity_id', type: 'uuid', nullable: true }) ownerIdentityId!:
    | string
    | null;
  @Column({ name: 'owner_workgroup_id', type: 'uuid', nullable: true }) ownerWorkgroupId!:
    | string
    | null;
  @Column({ name: 'attributes', type: 'jsonb', default: () => "'{}'::jsonb" })
  attributes!: AttributeValues;
}
