import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'monday',
  label: 'monday.com',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description: 'Enterprise SCIM users, teams and direct memberships; excludes board permissions.',
  documentation: 'https://support.monday.com/hc/en-us/articles/360021893619-SCIM-Provisioning-API',
  credentialLabel: 'SCIM bearer token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope: 'Enterprise SCIM users, teams and direct memberships; excludes board permissions.',
    setup:
      'Requires monday.com Enterprise. Generate a SCIM bearer token under Administration > Security > SCIM and use https://<account>.monday.com/scim/v2. Groups map to teams. Deactivation and team membership may affect paid seats; board-level permissions are excluded.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://example.monday.com/scim/v2',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
