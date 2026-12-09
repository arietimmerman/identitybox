import { HostingOperations } from '../../modules/hosting/hosting.operations';
import { CredentialProvidersController } from '../../modules/applications/credential-providers.operations';
import { connectorRegistry } from '../../modules/applications/connectors/connectors.registry';
import { TenantForksOperations } from '../../modules/tenants/tenant-forks.operations';
import { ConnectorsController } from '../../modules/applications/connectors.operations';
import { AdministrationDashboardController } from '../../modules/dashboard/dashboard.operations';
import { OAuthClientsController } from '../../modules/authentication/oauth.operations';
import { HistoryController } from '../../modules/history/history.operations';
import { SegregationOfDutiesController } from '../../modules/segregation-of-duties/segregation-of-duties.operations';
import {
  AccessRequestAdminController,
  AccessRequestsController,
} from '../../modules/access-requests/access-requests.operations';
import { AccountsController } from '../../modules/applications/accounts.operations';
import { ApplicationsController } from '../../modules/applications/applications.operations';
import { IdentityProvidersController } from '../../modules/authentication/identity-providers.operations';
import { CertificationsController } from '../../modules/certifications/certifications.operations';
import { identityHandlers } from '../../modules/identities/identities.operations';
import { IdentityConfigurationController } from '../../modules/identities/identity-configuration.operations';
import {
  AccessibleObjectsController,
  InternalAccessController,
} from '../../modules/internal-access/internal-access.operations';
import { FulfillmentController } from '../../modules/provisioning/fulfillment.operations';
import { ProvisioningController } from '../../modules/provisioning/provisioning.operations';
import {
  ReportingController,
  ReportsController,
} from '../../modules/reporting/reporting.operations';
import { RolesController } from '../../modules/roles/roles.operations';
import { TasksController } from '../../modules/tasks/tasks.operations';
import { WorkgroupsController } from '../../modules/workgroups/workgroups.operations';

// One registry for HTTP, MCP and discovery. Handlers retain validation and authorization metadata.
import { WorkspaceController } from './workspace.operations';

export const domainOperationHandlers = [
  ...Object.values(connectorRegistry).flatMap((registration) => registration.operations ?? []),
  TenantForksOperations,
  HostingOperations,
  ConnectorsController,
  CredentialProvidersController,
  OAuthClientsController,
  HistoryController,
  AdministrationDashboardController,
  WorkspaceController,
  SegregationOfDutiesController,
  AccountsController,
  ApplicationsController,
  RolesController,
  IdentityConfigurationController,
  WorkgroupsController,
  CertificationsController,
  FulfillmentController,
  InternalAccessController,
  AccessibleObjectsController,
  ReportingController,
  ReportsController,
  ProvisioningController,
  AccessRequestAdminController,
  AccessRequestsController,
  TasksController,
  IdentityProvidersController,
];

export const explicitOperations = [...identityHandlers];
