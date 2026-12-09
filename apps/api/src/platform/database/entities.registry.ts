import { Tenant } from './tenant.entity';
import { Role } from '../../modules/roles/role.entity';
import {
  AccessRequestPolicy,
  AccessWorkflow,
  AccessWorkflowBinding,
  AccessRequest,
  AccessRequestItem,
  AccessApproval,
  AccessNotification,
} from '../../modules/access-requests/access-request.entities';
import { Account, AccountAuthorization } from '../../modules/applications/account.entities';
import { Application } from '../../modules/applications/application.entity';
import {
  Authorization,
  AuthorizationAssignment,
} from '../../modules/applications/entitlement.entities';
import {
  IdentityAttributeDefinition,
  IdentityAttributeMapping,
  IdentityAttributeRefreshPlan,
  IdentityType,
} from '../../modules/identities/identity-configuration.entities';
import { IdentityRefreshTask } from '../../modules/identities/identity-refresh-task.entity';
import { Identity } from '../../modules/identities/identity.entity';
import { ProvisioningOperation } from '../../modules/provisioning/provisioning-operation.entity';
import {
  RoleAssignment,
  RoleAuthorization,
  RoleInclusion,
} from '../../modules/roles/role-membership.entities';
import { ScheduledTask } from '../../modules/tasks/scheduled-task.entity';
import { Workgroup, WorkgroupMember } from '../../modules/workgroups/workgroup.entities';

export const databaseEntities = [
  Tenant,
  Role,
  AccessRequestPolicy,
  AccessWorkflow,
  AccessWorkflowBinding,
  AccessRequest,
  AccessRequestItem,
  AccessApproval,
  AccessNotification,
  IdentityType,
  IdentityAttributeMapping,
  IdentityAttributeRefreshPlan,
  IdentityRefreshTask,
  ScheduledTask,
  IdentityAttributeDefinition,
  Identity,
  Workgroup,
  WorkgroupMember,
  Application,
  Account,
  ProvisioningOperation,
  Authorization,
  RoleInclusion,
  RoleAuthorization,
  RoleAssignment,
  AuthorizationAssignment,
  AccountAuthorization,
];
