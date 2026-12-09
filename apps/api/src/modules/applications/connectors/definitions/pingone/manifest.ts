import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'pingone',
  label: 'PingOne',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Environment users, groups and direct memberships; excludes dynamic membership writes.',
  documentation:
    'https://developer.pingidentity.com/pingone-api/platform/users/users-1/read-all-users.html',
  credentialLabel: 'Environment API access token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope: 'Environment users, groups and direct memberships; excludes dynamic membership writes.',
    setup:
      'Supply a current worker-application access token for the selected environment with identity-directory read and enabled write privileges. Token renewal uses the existing credential mechanism, not this adapter. Creation requires username and population/id. Only DIRECT membership is observed; dynamic/inherited memberships are excluded. Dynamic or external groups reject direct writes. Profile PATCH and enabled-state PUT remain separate.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://api.pingone.com/v1/environments/example',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
