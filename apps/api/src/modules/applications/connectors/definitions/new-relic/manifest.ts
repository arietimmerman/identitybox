import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'new-relic',
  label: 'New Relic',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Authentication-domain SCIM users, groups and direct memberships; excludes account-role grant evaluation.',
  documentation:
    'https://docs.newrelic.com/docs/accounts/accounts/automated-user-management/scim-support-automated-user-management/',
  credentialLabel: 'SCIM bearer token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'Authentication-domain SCIM users, groups and direct memberships; excludes account-role grant evaluation.',
    setup:
      'Enable automated user management for the intended authentication domain and generate a SCIM bearer token. Choose the documented US or EU SCIM endpoint. Groups govern access only through separately configured New Relic grants; these grants are not expanded here. User types and licenses remain provider configuration.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://scim-provisioning.service.newrelic.com/scim/v2',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
