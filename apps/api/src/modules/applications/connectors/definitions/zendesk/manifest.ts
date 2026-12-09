import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'zendesk',
  label: 'Zendesk',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Support users, agent groups and direct memberships. Disable suspends a user; end users and agents remain distinct in source attributes.',
  documentation: 'https://developer.zendesk.com/api-reference/ticketing/users/users/',
  credentialLabel: 'OAuth access token',
  credentialInstructions:
    'Use an administrator credential scoped to the documented inventory and enabled write operations. Store it as the application credential or an approved vault reference. Access tokens must be rotated before expiry; this connector does not refresh them.',
  configurationHelp: {
    setup: 'Use an administrator OAuth token with read/write scopes for the selected operations.',
    requiredCreateAttributes: ['email', 'name'],
    scope:
      'Support users and agent groups. Disable sets suspended, not the read-only active field.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'Zendesk instance URL',
      default: 'https://example.zendesk.com',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
