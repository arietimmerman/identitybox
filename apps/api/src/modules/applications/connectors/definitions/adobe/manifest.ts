import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'adobe',
  label: 'Adobe',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description: 'Organization users, user groups and product profiles; excludes technical accounts.',
  documentation: 'https://adobe-apiplatform.github.io/umapi-documentation/en/',
  credentialLabel: 'Adobe IMS access token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope: 'Organization users, user groups and product profiles; excludes technical accounts.',
    setup:
      'Enable UMAPI for an Adobe enterprise organization. Set organizationId to the AdobeOrg ID and clientId to the integration API key. Supply a current IMS OAuth server-to-server access token. This adapter does not refresh Adobe tokens. It governs existing user-group and product-profile membership; account creation and termination are outside its scope.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://usermanagement.adobe.io/v2/usermanagement',
      immutable: true,
    },
    {
      key: 'organizationId',
      label: 'Adobe organization ID',
      default: 'example@AdobeOrg',
      immutable: true,
    },
    {
      key: 'clientId',
      label: 'Adobe API client ID',
      default: 'example-client',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
