import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'dropbox-business',
  label: 'Dropbox Business',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Team members, groups and direct memberships. Suspend and unsuspend existing members; invitations, removal and content transfer are not automated.',
  documentation: 'https://www.dropbox.com/developers/documentation/http/teams',
  credentialLabel: 'Team OAuth access token',
  credentialInstructions:
    'Use an administrator credential scoped to the documented inventory and enabled write operations. Store it as the application credential or an approved vault reference. Access tokens must be rotated before expiry; this connector does not refresh them.',
  configurationHelp: {
    setup:
      'Use a team OAuth token with members.read and groups.read; add members.write for suspension.',
    scope:
      'Team members including removed records and direct group membership. Suspension does not wipe device data.',
  },
  fields: [],
  actions: ['aggregate', 'enable', 'disable'],
} as const satisfies ConnectorManifest;
