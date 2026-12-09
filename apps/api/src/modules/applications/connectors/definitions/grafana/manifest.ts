import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'grafana',
  label: 'Grafana',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'One organization\u2019s users, teams and direct memberships; excludes cross-organization users and folder permissions.',
  documentation:
    'https://grafana.com/docs/grafana/latest/developer-resources/api-reference/http-api/',
  credentialLabel: 'Administrative API bearer token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'One organization\u2019s users, teams and direct memberships; excludes cross-organization users and folder permissions.',
    setup:
      'Use a Grafana service-account bearer token with organization user/team read and team-membership write permissions (edition-dependent RBAC). Set organizationId; every execution verifies /api/org matches it. This connector uses organization endpoints and does not require the global server-administrator user API. Only team assignment/removal is automated.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://example.grafana.net',
      immutable: true,
    },
    {
      key: 'organizationId',
      label: 'Grafana organization ID',
      default: '1',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
