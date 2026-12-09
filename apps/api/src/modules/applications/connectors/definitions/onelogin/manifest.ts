import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'onelogin',
  label: 'OneLogin',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Users, roles and directly assigned role memberships; excludes calculated effective application access.',
  documentation: 'https://developers.onelogin.com/api-docs/',
  credentialLabel: 'JSON: clientId and clientSecret',
  credentialMultiline: true,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'Users, roles and directly assigned role memberships; excludes calculated effective application access.',
    setup:
      'Create an API credential with Manage Users or Manage All permissions. Store JSON clientId/clientSecret. The adapter acquires a token at the configured OneLogin origin and reads v2 users/roles with Link pagination. Creation requires username and email. Enable sets status=1 and disable sets status=2 (suspended). Role membership writes use the v2 role-users API; mappings may separately affect access and must be reviewed.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://example.onelogin.com/api/2',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
