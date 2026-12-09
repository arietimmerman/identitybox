import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'google-workspace',
  label: 'Google Workspace',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Admin SDK users, groups and direct memberships. Authorize Directory API scopes and an administrator role or domain-wide delegation.',
  documentation: 'https://developers.google.com/workspace/admin/directory/reference/rest',
  credentialLabel: 'Service-account JSON key',
  fields: [
    {
      key: 'customerId',
      label: 'Google customer ID (not my_customer)',
      default: '',
      immutable: true,
      placeholder: 'C01234567',
    },
    {
      key: 'delegatedAdmin',
      label: 'Delegated administrator email (if using delegation)',
      default: '',
      immutable: false,
      optional: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
  credentialMultiline: true,
  credentialHelp:
    'Paste the service-account JSON key. Its private key stays in the encrypted credential store; token destinations are fixed by this connector.',
} as const satisfies ConnectorManifest;
