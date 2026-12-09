import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'servicenow',
  label: 'ServiceNow',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Users, groups and direct group memberships through the Table API. Requires table and field ACL access; roles and ticket workflows are outside this connector.',
  documentation: 'https://www.servicenow.com/docs/r/xanadu/api-reference/rest-apis/c_TableAPI.html',
  credentialLabel: 'OAuth access token',
  credentialInstructions:
    'Use an administrator credential scoped to the documented inventory and enabled write operations. Store it as the application credential or an approved vault reference. Access tokens must be rotated before expiry; this connector does not refresh them.',
  configurationHelp: {
    setup:
      'Grant table and field ACL access to sys_user, sys_user_group and sys_user_grmember. The Table API must return X-Total-Count.',
    requiredCreateAttributes: ['user_name'],
    scope:
      'ACL/domain-visible users and groups. Verify roster completeness before missing-account policies.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'ServiceNow instance URL',
      default: 'https://example.service-now.com',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
