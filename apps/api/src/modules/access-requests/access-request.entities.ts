import { Column, Entity, VirtualColumn } from 'typeorm';
import { TenantEntity } from '../../platform/database/tenant.entity';

@Entity('access_request_policies')
export class AccessRequestPolicy extends TenantEntity {
  @Column({ name: 'allow_self', type: 'boolean', default: true }) allowSelf!: boolean;
  @Column({ name: 'delegation', type: 'jsonb', default: () => "'[]'::jsonb" }) delegation!: Record<
    string,
    unknown
  >[];
}

@Entity('access_workflows')
export class AccessWorkflow extends TenantEntity {
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'jsonb' }) steps!: Record<string, unknown>[];
  @Column({ type: 'boolean', default: true }) active!: boolean;
}

@Entity('access_workflow_bindings')
export class AccessWorkflowBinding extends TenantEntity {
  @Column({ type: 'text', default: 'grant' }) action!: 'grant' | 'remove';
  @Column({ name: 'target_role_id', type: 'uuid', nullable: true }) targetRoleId!: string | null;
  @Column({ name: 'target_authorization_id', type: 'uuid', nullable: true })
  targetAuthorizationId!: string | null;
  @VirtualColumn({
    type: 'text',
    query: (a) => `CASE WHEN ${a}.target_role_id IS NOT NULL THEN 'role' ELSE 'authorization' END`,
  })
  targetType!: 'role' | 'authorization';
  @VirtualColumn({
    type: 'uuid',
    query: (a) => `coalesce(${a}.target_role_id,${a}.target_authorization_id)`,
  })
  targetId!: string;
  @Column({ name: 'workflow_id', type: 'uuid' }) workflowId!: string;
}

@Entity('access_requests')
export class AccessRequest extends TenantEntity {
  @Column({ type: 'text', default: 'grant' }) action!: 'grant' | 'remove';
  @Column({ name: 'requester_identity_id', type: 'uuid' }) requesterIdentityId!: string;
  @Column({ type: 'text', default: 'pending' }) status!:
    | 'pending'
    | 'approved'
    | 'rejected'
    | 'cancelled'
    | 'partial';
  @Column({ type: 'text', nullable: true }) comment!: string | null;
}

@Entity('access_request_items')
export class AccessRequestItem extends TenantEntity {
  @Column({ type: 'text', default: 'grant' }) action!: 'grant' | 'remove';
  @VirtualColumn({
    type: 'jsonb',
    query: (
      a,
    ) => `SELECT coalesce(jsonb_agg(link.assignment_id ORDER BY link.assignment_id),'[]'::jsonb) FROM (
    SELECT assignment_id FROM request_item_role_assignments WHERE tenant_id=${a}.tenant_id AND item_id=${a}.id
    UNION ALL SELECT assignment_id FROM request_item_authorization_assignments WHERE tenant_id=${a}.tenant_id AND item_id=${a}.id
  ) link`,
  })
  assignmentIds!: string[];
  @Column({ name: 'fulfillment_note', type: 'text', nullable: true }) fulfillmentNote!:
    | string
    | null;
  @Column({ name: 'request_id', type: 'uuid' }) requestId!: string;
  @Column({ name: 'identity_id', type: 'uuid' }) identityId!: string;
  @Column({ name: 'target_role_id', type: 'uuid', nullable: true }) targetRoleId!: string | null;
  @Column({ name: 'target_authorization_id', type: 'uuid', nullable: true })
  targetAuthorizationId!: string | null;
  @VirtualColumn({
    type: 'text',
    query: (a) => `CASE WHEN ${a}.target_role_id IS NOT NULL THEN 'role' ELSE 'authorization' END`,
  })
  targetType!: 'role' | 'authorization';
  @VirtualColumn({
    type: 'uuid',
    query: (a) => `coalesce(${a}.target_role_id,${a}.target_authorization_id)`,
  })
  targetId!: string;
  @Column({ name: 'workflow_id', type: 'uuid' }) workflowId!: string;
  @Column({ name: 'workflow_steps', type: 'jsonb' }) workflowSteps!: Record<string, unknown>[];
  @Column({ name: 'form_responses', type: 'jsonb', default: () => "'{}'::jsonb" })
  formResponses!: import('../../contracts/workflow').FormResponses;
  @Column({ name: 'skipped_steps', type: 'jsonb', default: () => "'[]'::jsonb" })
  skippedSteps!: number[];
  @Column({ name: 'current_step', type: 'integer', default: 0 }) currentStep!: number;
  @Column({ type: 'text', default: 'pending' }) status!:
    | 'pending'
    | 'approved'
    | 'rejected'
    | 'cancelled';
  @Column({ type: 'text', nullable: true }) reason!: string | null;
}

@Entity('access_approvals')
export class AccessApproval extends TenantEntity {
  @Column({ name: 'item_id', type: 'uuid' }) itemId!: string;
  @Column({ name: 'step_index', type: 'integer' }) stepIndex!: number;
  @Column({ name: 'approver_identity_id', type: 'uuid' }) approverIdentityId!: string;
  @Column({ type: 'text', default: 'waiting' }) status!:
    | 'waiting'
    | 'pending'
    | 'approved'
    | 'rejected'
    | 'skipped';
  @Column({ type: 'text', nullable: true }) comment!: string | null;
  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true }) decidedAt!: Date | null;
}

@Entity('access_notifications')
export class AccessNotification extends TenantEntity {
  @Column({ name: 'item_id', type: 'uuid', nullable: true }) itemId!: string | null;
  @Column({ name: 'certification_item_id', type: 'uuid', nullable: true }) certificationItemId!:
    | string
    | null;
  @Column({ name: 'identity_id', type: 'uuid' }) identityId!: string;
  @Column({ type: 'text' }) subject!: string;
  @Column({ type: 'text' }) message!: string;
  @Column({ name: 'email_status', type: 'text', default: 'pending' }) emailStatus!:
    | 'pending'
    | 'sent'
    | 'failed';
  @Column({ name: 'email_attempts', type: 'integer', default: 0 }) emailAttempts!: number;
  @Column({ name: 'email_next_attempt_at', type: 'timestamptz', default: () => 'now()' })
  emailNextAttemptAt!: Date;
}
