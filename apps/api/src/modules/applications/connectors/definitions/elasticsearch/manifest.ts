import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'elasticsearch',
  label: 'Elasticsearch',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Native-realm users, roles and direct role assignments; excludes external-realm users and effective privileges.',
  documentation: 'https://www.elastic.co/docs/api/elasticsearch/group/endpoint-security',
  credentialLabel: 'Elasticsearch encoded API key',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'Native-realm users, roles and direct role assignments; excludes external-realm users and effective privileges.',
    setup:
      'Supply an encoded Elasticsearch API key with read_security/manage_security privileges appropriate to enabled operations. Use a public HTTPS cluster endpoint with its normal certificate validation. Users come from the native security realm; external-realm users are absent. Account creation is unavailable because Elasticsearch requires a password or password hash and this connector does not issue credentials. Update changes profile fields; enable/disable uses dedicated security endpoints. Role membership changes read the complete existing role list first; avoid concurrent role controllers.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://example.es.europe-west1.gcp.cloud.es.io',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
