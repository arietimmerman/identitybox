import type { Component } from 'vue';
import type { Section } from './navigation';
import OAuthClients from '../features/security/views/OAuthClients.vue';
import IdentityProviders from '../features/security/views/IdentityProviders.vue';
import CredentialProviders from '../features/security/views/CredentialProviders.vue';
import LoginSecurity from '../features/security/views/LoginSecurity.vue';
import InternalAccess from '../features/security/views/InternalAccess.vue';
import AccessibleObjects from '../features/directory/views/AccessibleObjects.vue';
import AdministrationDashboard from '../features/dashboard/views/AdministrationDashboard.vue';
import History from '../features/history/views/History.vue';
import Reports from '../features/reports/views/Reports.vue';
import Accounts from '../features/accounts/views/Accounts.vue';
import Lifecycle from '../features/lifecycle/views/Lifecycle.vue';
import Applications from '../features/applications/views/Applications.vue';
import Entitlements from '../features/entitlements/views/Entitlements.vue';
import Workgroups from '../features/workgroups/views/Workgroups.vue';
import Identities from '../features/identities/views/Identities.vue';
import IdentityConfiguration from '../features/identities/views/IdentityConfiguration.vue';
import Certifications from '../features/certifications/views/Certifications.vue';
import Fulfillment from '../features/fulfillment/views/Fulfillment.vue';
import Tasks from '../features/tasks/views/Tasks.vue';
import Roles from '../features/roles/views/Roles.vue';
import Notifications from '../features/notifications/views/Notifications.vue';
import SegregationOfDuties from '../features/segregation-of-duties/views/SegregationOfDuties.vue';
import RequestInsight from '../features/access-requests/views/RequestInsight.vue';
import AccessRequests from '../features/access-requests/views/AccessRequests.vue';

/** Page composition; navigation owns access areas and stable hashes. */
export const workspacePages: Record<
  Section,
  {
    component: Component;
    props?: Record<string, unknown>;
    context?: ('isAdmin' | 'tenant' | 'readOnly')[];
  }
> = {
  'oauth-clients': { component: OAuthClients },
  'identity-providers': { component: IdentityProviders },
  'credential-providers': { component: CredentialProviders },
  'login-security': { component: LoginSecurity, context: ['tenant'] },
  'internal-access': { component: InternalAccess },
  'accessible-objects': { component: AccessibleObjects },
  dashboard: { component: AdministrationDashboard },
  history: { component: History },
  reports: { component: Reports },
  accounts: { component: Accounts },
  lifecycle: { component: Lifecycle },
  applications: { component: Applications },
  entitlements: { component: Entitlements },
  workgroups: { component: Workgroups },
  directory: { component: Identities },
  identities: { component: IdentityConfiguration },
  certifications: { component: Certifications, props: { isAdmin: false } },
  campaigns: { component: Certifications, props: { isAdmin: true } },
  fulfillment: { component: Fulfillment, props: { isAdmin: false } },
  'fulfillment-admin': { component: Fulfillment, props: { isAdmin: true } },
  tasks: { component: Tasks },
  roles: { component: Roles },
  notifications: { component: Notifications },
  'segregation-of-duties': { component: SegregationOfDuties },
  'request-insight': { component: RequestInsight },
  'access-requests': {
    component: AccessRequests,
    context: ['isAdmin'],
    props: { view: 'requests' },
  },
  'access-approvals': {
    component: AccessRequests,
    context: ['isAdmin'],
    props: { view: 'approvals' },
  },
  'access-request-admin': {
    component: AccessRequests,
    context: ['isAdmin'],
    props: { view: 'admin' },
  },
};
