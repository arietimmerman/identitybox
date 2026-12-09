import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'bitwarden',
  label: 'Bitwarden',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Organization members, groups and direct memberships; excludes vault contents and collection permissions.',
  documentation: 'https://bitwarden.com/help/public-api/',
  credentialLabel: 'JSON: clientId and clientSecret (Organization API key)',
  credentialMultiline: true,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'Organization members, groups and direct memberships; excludes vault contents and collection permissions.',
    setup:
      'Use an Organization Public API key from the organization owner. Store JSON clientId (organization-prefixed ID) and clientSecret. The adapter exchanges it for an api.organization token at the matching US/EU identity endpoint per execution. It reads /members, /groups and group /member-ids, and replaces member IDs only after reading the complete existing list. Concurrent membership administration by another controller must be avoided.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://api.bitwarden.com/public',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
