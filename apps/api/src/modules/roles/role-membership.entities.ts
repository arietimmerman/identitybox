import { Column, Entity } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';
import { AccessAssignment } from '../provisioning/access-assignment.entity';

@Entity('role_inclusions')
export class RoleInclusion extends TenantEntity {
  @Column({ name: 'role_id', type: 'uuid' }) roleId!: string;
  @Column({ name: 'included_role_id', type: 'uuid' }) includedRoleId!: string;
}

@Entity('role_authorizations')
export class RoleAuthorization extends TenantEntity {
  @Column({ name: 'account_type', type: 'text', nullable: true }) accountType!: string | null;
  @Column({ name: 'role_id', type: 'uuid' }) roleId!: string;
  @Column({ name: 'authorization_id', type: 'uuid' }) authorizationId!: string;
}

@Entity('role_assignments')
export class RoleAssignment extends AccessAssignment {
  @Column({ name: 'role_id', type: 'uuid' }) roleId!: string;
}
