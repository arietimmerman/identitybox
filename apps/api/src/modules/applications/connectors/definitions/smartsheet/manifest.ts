import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'smartsheet',
  label: 'Smartsheet',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Organization users, visible groups and direct memberships. Deletion and suspension are deliberately unavailable; verify group visibility with the token owner.',
  documentation: 'https://developers.smartsheet.com/api/smartsheet/openapi/users/list-users',
  credentialLabel: 'System administrator API token',
  credentialInstructions:
    'Use an administrator credential scoped to the documented inventory and enabled write operations. Store it as the application credential or an approved vault reference. Access tokens must be rotated before expiry; this connector does not refresh them.',
  configurationHelp: {
    setup: 'Use a regional API endpoint and a System Administrator token with group visibility.',
    requiredCreateAttributes: ['email'],
    scope:
      'Visible organization users/groups; verify completeness. Suspension and deletion are not available.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'Regional API URL',
      default: 'https://api.smartsheet.com/2.0',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
