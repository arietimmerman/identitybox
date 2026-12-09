import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'tableau-cloud',
  label: 'Tableau Cloud',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Site SCIM users, groups and direct memberships. Disable removes the user license; it is not a global identity suspension.',
  documentation: 'https://help.tableau.com/current/api/scim-api/en-us/index.html',
  credentialLabel: 'SCIM bearer token',
  credentialInstructions:
    'Use an administrator credential scoped to the documented inventory and enabled write operations. Store it as the application credential or an approved vault reference. Access tokens must be rotated before expiry; this connector does not refresh them.',
  configurationHelp: {
    setup:
      'Enable site SCIM and copy the standard base URL and token from Tableau authentication settings.',
    requiredCreateAttributes: ['userName'],
    scope:
      'Site users/groups. Disable means unlicensed; updates accept siteRoles and active, not general profile fields.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'SCIM base URL from Tableau settings',
      default: 'https://scim.online.tableau.com/pods/example/sites/example/scim/v2',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
