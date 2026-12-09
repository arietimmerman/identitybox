import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'snowflake',
  label: 'Snowflake',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'SCIM-owned users, roles and direct user-role grants. Does not expand inherited roles or govern SQL object privileges.',
  documentation: 'https://docs.snowflake.com/en/user-guide/scim-api-references',
  credentialLabel: 'SCIM integration bearer token',
  credentialInstructions:
    'Use an administrator credential scoped to the documented inventory and enabled write operations. Store it as the application credential or an approved vault reference. Access tokens must be rotated before expiry; this connector does not refresh them.',
  configurationHelp: {
    setup:
      'Create a SCIM security integration, configure its owning provisioning role and generate a SCIM bearer token.',
    requiredCreateAttributes: ['userName'],
    scope:
      'SCIM-owned users and roles with direct grants; inherited roles and SQL object privileges are excluded.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'Snowflake SCIM endpoint',
      default: 'https://example.snowflakecomputing.com/scim/v2',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
