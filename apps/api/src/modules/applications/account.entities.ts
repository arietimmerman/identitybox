import { Column, Entity, VirtualColumn } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';
import { AttributeValues } from '../identities/identity.types';

@Entity('accounts')
export class Account extends TenantEntity {
  @Column({ name: 'application_id', type: 'uuid' }) applicationId!: string;
  @Column({ name: 'identity_id', type: 'uuid', nullable: true }) identityId!: string | null;
  @Column({ name: 'manually_correlated', type: 'boolean', default: false })
  manuallyCorrelated!: boolean;
  @Column({ name: 'account_type', type: 'text', default: 'user' }) accountType!: string;
  @Column({ name: 'external_id', type: 'text' }) externalId!: string;
  @Column({ name: 'username', type: 'text' }) username!: string;
  @Column({ name: 'kind', type: 'text', default: 'personal' }) kind!:
    | 'personal'
    | 'service'
    | 'shared';
  @Column({ name: 'status', type: 'text', default: 'unknown' }) status!:
    | 'active'
    | 'disabled'
    | 'locked'
    | 'deleted'
    | 'unknown';
  @VirtualColumn({
    type: 'timestamptz',
    query: (alias) =>
      `SELECT account_last_observed(${alias}.tenant_id,${alias}.id,${alias}.last_observed_at)`,
  })
  lastObservedAt!: Date | null;
  @Column({ name: 'attributes', type: 'jsonb', default: () => "'{}'::jsonb" })
  attributes!: AttributeValues;
}

@Entity('account_authorizations')
export class AccountAuthorization extends TenantEntity {
  @Column({ name: 'application_id', type: 'uuid' }) applicationId!: string;
  @Column({ name: 'account_id', type: 'uuid' }) accountId!: string;
  @Column({ name: 'authorization_id', type: 'uuid' }) authorizationId!: string;
  @Column({ name: 'source', type: 'text' }) source!: string;
  @VirtualColumn({
    type: 'timestamptz',
    query: (alias) =>
      `SELECT account_last_observed(${alias}.tenant_id,${alias}.account_id,${alias}.observed_at)`,
  })
  observedAt!: Date;
}
