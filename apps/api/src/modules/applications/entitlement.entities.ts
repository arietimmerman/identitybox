import { Column, Entity } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';
import { AttributeValues } from '../identities/identity.types';
import { AccessAssignment } from '../provisioning/access-assignment.entity';

@Entity('authorizations')
export class Authorization extends TenantEntity {
  @Column({ name: 'application_id', type: 'uuid' }) applicationId!: string;
  @Column({ name: 'external_id', type: 'text' }) externalId!: string;
  @Column({ name: 'name', type: 'text' }) name!: string;
  @Column({ name: 'description', type: 'text', nullable: true }) description!: string | null;
  @Column({ name: 'kind', type: 'text' }) kind!: string;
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
  @Column({ name: 'provisioning_account_type', type: 'text', nullable: true })
  provisioningAccountType!: string | null;
  @Column({ name: 'privileged', type: 'boolean', default: false }) privileged!: boolean;
  @Column({ name: 'attributes', type: 'jsonb', default: () => "'{}'::jsonb" })
  attributes!: AttributeValues;
}

@Entity('authorization_assignments')
export class AuthorizationAssignment extends AccessAssignment {
  @Column({ name: 'authorization_id', type: 'uuid' }) authorizationId!: string;
}
