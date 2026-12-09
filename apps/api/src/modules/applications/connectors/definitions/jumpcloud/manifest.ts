import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'jumpcloud',
  label: 'JumpCloud',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description: 'Directory users, user groups and direct memberships; excludes device associations.',
  documentation: 'https://docs.jumpcloud.com/',
  credentialLabel: 'JumpCloud API key',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope: 'Directory users, user groups and direct memberships; excludes device associations.',
    setup:
      'Supply a JumpCloud administrator API key with read access to systemusers and v2 usergroups, plus write privileges for enabled operations. Version 1 user records and version 2 user-group records are normalized together. User-group membership operations use the documented op/type/id patch form. Dynamic groups reject manual membership writes. Creation does not set a password; configure the provider onboarding policy separately.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://console.jumpcloud.com/api',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
