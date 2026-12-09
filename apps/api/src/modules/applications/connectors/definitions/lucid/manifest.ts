import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'lucid',
  label: 'Lucid',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Enterprise SCIM users and groups or teams selected by the token\u2019s integration; excludes document shares.',
  documentation: 'https://developer.lucid.co/reference/overview-scim',
  credentialLabel: 'SCIM bearer token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'Enterprise SCIM users and groups or teams selected by the token\u2019s integration; excludes document shares.',
    setup:
      'Requires Lucid Enterprise and a SCIM token for either admin management (organizational groups) or content access (teams). Use a separate Identitybox application per integration. SCIM licensing can require auto-purchase licenses. Group membership does not represent every document share.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://users.lucid.app/scim/v2',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
