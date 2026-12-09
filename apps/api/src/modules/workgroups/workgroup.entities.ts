import { Column, Entity } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';

@Entity('workgroups')
export class Workgroup extends TenantEntity {
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'text', nullable: true }) description!: string | null;
}

@Entity('workgroup_members')
export class WorkgroupMember extends TenantEntity {
  @Column({ name: 'workgroup_id', type: 'uuid' }) workgroupId!: string;
  @Column({ name: 'identity_id', type: 'uuid' }) identityId!: string;
}
