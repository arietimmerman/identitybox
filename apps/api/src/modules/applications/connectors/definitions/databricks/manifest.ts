import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'databricks',
  label: 'Databricks',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Account SCIM users, groups and direct memberships; excludes service principals and inherited workspace access.',
  documentation: 'https://docs.databricks.com/api/account/accountusers',
  credentialLabel: 'SCIM bearer token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'Account SCIM users, groups and direct memberships; excludes service principals and inherited workspace access.',
    setup:
      'Copy the account SCIM endpoint for your cloud and account ID, using /api/2.0/accounts/<account>/scim/v2 or /api/2.1/accounts/<account>/scim/v2. Supply an account-admin bearer token authorized for SCIM. This is account-level provisioning, not a workspace-local user directory. Service principals and inherited workspace assignments are excluded.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://accounts.cloud.databricks.com/api/2.0/accounts/example/scim/v2',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
