import type { ConnectorManifest } from '../types';

/** Browser-safe connector onboarding metadata, also available to MCP through connector discovery. */
export const setupMetadata = {
  federation: {
    metadata: {
      method: 'GET',
      path: '/api/v1/connectors/entra/federation',
      query: { directoryId: 'Entra directory UUID', clientId: 'Entra application client UUID' },
    },
    savedApplication: { method: 'GET', path: '/api/v1/applications/:id/federation' },
    instructions:
      'For the Entra protocol, use workloadIdentity=identitybox for the built-in issuer. Request metadata with both Entra IDs to receive the exact subject, portalFields for every Entra form field, federatedCredential JSON, Graph creation request and complete setup steps. Application create/update/detail also return federation for this mode. No shared client secret is needed. Entra trust and Graph admin consent must be configured before testing. External workload aliases and client secrets remain supported.',
  },
};
export const credentialInstructions =
  'For Entra built-in federation, read the federation metadata and setup steps first; do not supply a client secret. For secret-based authentication, use ApplicationBody.clientSecret or credentialReference. Never put secrets in connectorConfig.';

export const manifest = {
  id: 'entra',
  label: 'Microsoft Entra ID',
  parent: 'webservices',
  editor: 'remote',
  description: 'Connect Microsoft Graph with directory-specific client credentials.',
  documentation: 'https://learn.microsoft.com/en-us/graph/overview',
  selectable: true,
  configurationHelp: setupMetadata,
  credentialInstructions,
  credentialLabel: 'Application credential',
  fields: [],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
