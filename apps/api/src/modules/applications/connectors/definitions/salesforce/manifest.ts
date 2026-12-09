import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'salesforce',
  label: 'Salesforce',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Users, public groups and direct user memberships. Deactivation retains the Salesforce user; profiles and permission sets are outside this connector.',
  documentation:
    'https://developer.salesforce.com/docs/platform/api-rest/guide/resources-query.html',
  credentialLabel: 'OAuth access token',
  credentialInstructions:
    'Use an administrator credential scoped to the documented inventory and enabled write operations. Store it as the application credential or an approved vault reference. Access tokens must be rotated before expiry; this connector does not refresh them.',
  configurationHelp: {
    setup:
      'Authorize an API-enabled Salesforce administrator. Grant User, Group and GroupMember visibility and only the writes you enable.',
    requiredCreateAttributes: [
      'Username',
      'Email',
      'LastName',
      'Alias',
      'TimeZoneSidKey',
      'LocaleSidKey',
      'EmailEncodingKey',
      'LanguageLocaleKey',
      'ProfileId',
    ],
    scope:
      'Regular/public groups and direct user membership; profiles, permission sets and nested group expansion are not included.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'Salesforce instance URL',
      default: 'https://example.my.salesforce.com',
      immutable: true,
    },
    {
      key: 'apiVersion',
      label: 'REST API version',
      default: 'v62.0',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
