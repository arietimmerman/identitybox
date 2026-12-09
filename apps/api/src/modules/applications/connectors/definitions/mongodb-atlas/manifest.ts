import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'mongodb-atlas',
  label: 'MongoDB Atlas',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Organization users, teams and explicit organization roles; excludes database users and inherited project privileges.',
  documentation: 'https://www.mongodb.com/docs/api/doc/atlas-admin-api-v2/',
  credentialLabel: 'JSON: clientId and clientSecret (service account)',
  credentialMultiline: true,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'Organization users, teams and explicit organization roles; excludes database users and inherited project privileges.',
    setup:
      'Create an Atlas service account with organization member/read access and team-management privileges for writes. Store clientId/clientSecret as JSON; OAuth uses the fixed Atlas token endpoint. Set the 24-character organizationId. The versioned 2025-03-12 API includes active and pending members. Direct organization roles are imported as read-only role:<name> entitlements; only team membership is writable. Database users, credentials and effective project access are excluded.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://cloud.mongodb.com/api/atlas/v2',
      immutable: true,
    },
    {
      key: 'organizationId',
      label: 'Atlas organization ID',
      default: '0123456789abcdef01234567',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
