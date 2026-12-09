import type { ConnectorManifest } from '../types';
export const manifest = {
  editor: 'settings',
  parent: 'webservices',
  id: 'successfactors',
  label: 'SAP SuccessFactors',
  description:
    'Import users from the OData v2 User entity, including inactive users. Use an API user with complete roster permissions.',
  documentation:
    'https://help.sap.com/docs/successfactors-platform/sap-successfactors-api-reference-guide-odata-v2',
  credentialLabel: 'OAuth access token or API user password',
  fields: [
    {
      key: 'baseUrl',
      label: 'OData v2 URL',
      default: '',
      placeholder: 'https://api4.successfactors.com/odata/v2',
      immutable: true,
    },
    {
      key: 'username',
      optional: true,
      label: 'API username (optional; leave empty for OAuth bearer token)',
      default: '',
      placeholder: '',
      immutable: false,
    },
  ],
  actions: ['aggregate'],
} as const satisfies ConnectorManifest;
