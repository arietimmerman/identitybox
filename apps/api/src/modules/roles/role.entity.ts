import { Column, Entity } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';

@Entity('roles')
export class Role extends TenantEntity {
  @Column({ name: 'eligible_identity_types', type: 'jsonb', default: () => "'[]'::jsonb" })
  eligibleIdentityTypes!: string[];
  @Column({ length: 120 }) name!: string;
  @Column({ type: 'text', nullable: true }) description!: string | null;
  @Column({ type: 'text', default: 'business' }) kind!: 'business' | 'technical';
  @Column({ type: 'text', default: 'active' }) status!: 'active' | 'inactive' | 'archived';
  @Column({ name: 'owner_identity_id', type: 'uuid', nullable: true }) ownerIdentityId!:
    | string
    | null;
  @Column({ name: 'owner_workgroup_id', type: 'uuid', nullable: true }) ownerWorkgroupId!:
    | string
    | null;
  @Column({ name: 'assignment_rule', type: 'jsonb', nullable: true }) assignmentRule!: Record<
    string,
    unknown
  > | null;
}
