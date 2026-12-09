import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'duo',
  label: 'Cisco Duo',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Duo users, groups and direct memberships; excludes devices and authentication factors.',
  documentation: 'https://duo.com/docs/adminapi',
  credentialLabel: 'JSON: integrationKey and secretKey',
  credentialMultiline: true,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope: 'Duo users, groups and direct memberships; excludes devices and authentication factors.',
    setup:
      'Set the base URL to https://api-XXXXXXXX.duosecurity.com/admin. Use JSON integrationKey and secretKey from an Admin API application with resource read/write permissions. Paged inventory uses v2 users/groups/group-users endpoints; lifecycle and direct membership writes use v1. Requests use the documented HMAC-SHA1 canonical signing protocol. Enable sets status=active; disable sets status=disabled. Neither changes authentication factors. Directory-synchronized resources can reject writes and should be governed at their source.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://api-example.duosecurity.com/admin',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
