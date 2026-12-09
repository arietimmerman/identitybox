import { PublicMcp } from './authentication/public-mcp.service';
import { TenantForks } from './tenants/tenant-forks.service';
import { GovernanceMetrics } from './dashboard/governance-metrics.service';
import { AdministrationDashboard } from './dashboard/dashboard.service';
import { OAuthClients } from './authentication/oauth.service';
import { ObjectHistory } from './history/history.service';
import { AccessRequestConfiguration } from './access-requests/access-request-configuration.service';
import { AggregationTasks } from './tasks/aggregation-tasks.service';
import { SegregationOfDuties } from './segregation-of-duties/segregation-of-duties.service';
import { Module } from '@nestjs/common';
import { PlatformModule } from '../platform/platform.module';
import { AccessRequests } from './access-requests/access-requests.service';
import { AccessEmailWorker } from './access-requests/access-requests.worker';
import { Accounts } from './applications/accounts.service';
import { Applications } from './applications/applications.service';
import { AuthoritativeSources } from './applications/authoritative-source.service';
import { Correlations } from './applications/correlation.service';
import { AuthGuard } from './authentication/auth.guard';
import { AuthService } from './authentication/auth.service';
import { IdentityProviders } from './authentication/identity-providers.service';
import { TenantAdminGuard } from './authentication/tenant-admin.guard';
import { Certifications } from './certifications/certifications.service';
import { Identities } from './identities/identities.service';
import { IdentityConfiguration } from './identities/identity-configuration.service';
import { IdentityRefreshWorker } from './identities/identity-refresh.worker';
import { InternalAccess } from './internal-access/internal-access.service';
import { Provisioning } from './provisioning/provisioning.service';
import { Reporting } from './reporting/reporting.service';
import { RoleAssignmentWorker } from './roles/role-assignment.worker';
import { Roles } from './roles/roles.service';
import { Tasks } from './tasks/tasks.service';
import { Workgroups } from './workgroups/workgroups.service';

// Cross-domain services share one explicit composition root to avoid circular Nest modules.
const domainProviders = [
  TenantForks,
  ObjectHistory,
  AdministrationDashboard,
  GovernanceMetrics,
  SegregationOfDuties,
  Certifications,
  Accounts,
  InternalAccess,
  Reporting,
  RoleAssignmentWorker,
  IdentityRefreshWorker,
  AuthoritativeSources,
  Correlations,
  Identities,
  Applications,
  Provisioning,
  IdentityConfiguration,
  Tasks,
  AggregationTasks,
  Roles,
  Workgroups,
  AccessRequests,
  AccessRequestConfiguration,
  AccessEmailWorker,
  AuthService,
  OAuthClients,
  PublicMcp,
  AuthGuard,
  TenantAdminGuard,
  IdentityProviders,
];

@Module({
  imports: [PlatformModule],
  providers: domainProviders,
  exports: [PlatformModule, ...domainProviders],
})
export class DomainModule {}
