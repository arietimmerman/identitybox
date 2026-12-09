import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'meraki',
  label: 'Cisco Meraki',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Organization administrators and explicit organization/network access; excludes network clients.',
  documentation: 'https://developer.cisco.com/meraki/api-v1/get-organization-admins/',
  credentialLabel: 'Administrative API bearer token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'Organization administrators and explicit organization/network access; excludes network clients.',
    setup:
      'Use a Dashboard API key with access to the configured organizationId. This adapter reads administrator accounts and represents explicit organization/network access as read-only entitlement records. Create invites an administrator; update changes administrator fields. Assign/unassign, suspension and deletion are unavailable. SAML administrator roles and network clients are excluded.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://api.meraki.com/api/v1',
      immutable: true,
    },
    {
      key: 'organizationId',
      label: 'Meraki organization ID',
      default: '12345',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update'],
} as const satisfies ConnectorManifest;
