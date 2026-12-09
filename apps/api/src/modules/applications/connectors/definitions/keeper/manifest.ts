import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'keeper',
  label: 'Keeper',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Node-scoped SCIM users and teams; excludes vault contents and enterprise-wide role evaluation.',
  documentation:
    'https://docs.keeper.io/en/enterprise-guide/user-and-team-provisioning/azure-ad-provisioning-scim',
  credentialLabel: 'SCIM bearer token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'Node-scoped SCIM users and teams; excludes vault contents and enterprise-wide role evaluation.',
    setup:
      'Enable SCIM provisioning for a Keeper enterprise node and reserve the relevant email domain. Copy the node-specific endpoint and token. It reads users and teams only in that node. SCIM deactivation locks the managed user; provisioning may queue users/teams for approval. It does not create vault contents or prove vault activation.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://keepersecurity.com/api/rest/scim/v2/12345',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
