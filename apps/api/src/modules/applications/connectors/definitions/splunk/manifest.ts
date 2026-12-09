import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'splunk',
  label: 'Splunk Enterprise',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Local authentication users, roles and direct assignments; excludes external-directory users and effective capability expansion.',
  documentation:
    'https://help.splunk.com/en/splunk-enterprise/rest-api-reference/9.1/access-endpoints/access-endpoint-descriptions',
  credentialLabel: 'Splunk authentication token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'Local authentication users, roles and direct assignments; excludes external-directory users and effective capability expansion.',
    setup:
      'Supply a Splunk session authentication token with list_all_users and read-role permissions, plus edit_user for membership changes. Use the public HTTPS management endpoint; no TLS verification bypass is supported. Only content.type=Splunk users are governed. Roles are read-modify-written with repeated form parameters, preserving unrelated roles. Removing the last role is rejected. Password values and hashes are never inventory attributes.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://splunk.example.com',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
