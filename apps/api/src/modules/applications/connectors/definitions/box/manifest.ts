import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'box',
  label: 'Box',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Managed enterprise users, groups and direct memberships. User deletion and content transfer require separate administration.',
  documentation: 'https://developer.box.com/reference/get-users/',
  credentialLabel: 'Enterprise OAuth access token',
  credentialInstructions:
    'Use an administrator credential scoped to the documented inventory and enabled write operations. Store it as the application credential or an approved vault reference. Access tokens must be rotated before expiry; this connector does not refresh them.',
  configurationHelp: {
    setup:
      'Authorize an enterprise-admin app for managed users and groups. Rotate the OAuth access token through the credential store.',
    requiredCreateAttributes: ['login', 'name'],
    scope:
      'Managed enterprise users; external collaborators, content transfer and user deletion are excluded.',
  },
  fields: [],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
