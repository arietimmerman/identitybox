import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'jamf-pro',
  label: 'Jamf Pro',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Jamf Pro administrator accounts and groups; excludes managed-device end users and device inventory.',
  documentation:
    'https://developer.jamf.com/jamf-pro/docs/classic-api-minimum-required-privileges-and-endpoint-mapping',
  credentialLabel: 'JSON: clientId and clientSecret (API client)',
  credentialMultiline: true,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'Jamf Pro administrator accounts and groups; excludes managed-device end users and device inventory.',
    setup:
      'Use a Jamf Pro API client with Read User Accounts and Groups, and Update User Accounts and Groups for membership writes. Store clientId/clientSecret as JSON. OAuth tokens are acquired per execution. Classic API JSON reads enumerate administrator accounts/groups; XML writes replace the user account group list after reading it. Preserve all unrelated memberships and avoid concurrent writers. Password values from account responses are discarded. This is not device or device-owner aggregation.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://example.jamfcloud.com',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
