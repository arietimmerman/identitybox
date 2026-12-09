import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'docusign',
  label: 'DocuSign',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description: 'SCIM-managed users and permission groups in the configured DocuSign scope.',
  documentation:
    'https://support.docusign.com/s/document-item?bundleId=rrf1583359212854&topicId=xuw1746566890048.html',
  credentialLabel: 'SCIM bearer token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope: 'SCIM-managed users and permission groups in the configured DocuSign scope.',
    setup:
      'Enable SCIM for the intended DocuSign account in Organization settings and copy its generated Base URL and SCIM bearer token. Use the vendor-generated SCIM URL; the example is not an account discovery mechanism. Do not append the Entra-specific aadOptscim062020 query flag. Account visibility, supported groups and active-state behavior depend on the enabled DocuSign integration. Validate these in that account before automation.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://account.docusign.com/scim/v2',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
