import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'github-enterprise',
  label: 'GitHub Enterprise Managed Users',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  operationNotes: {
    delete:
      'Permanently suspends and anonymizes the managed user. Disable is the reversible suspension operation.',
  },
  description:
    'Enterprise Managed Users with open SCIM configured. Directory groups are distinct from repository permissions.',
  documentation:
    'https://docs.github.com/en/enterprise-cloud@latest/admin/managing-iam/provisioning-user-accounts-with-scim/provisioning-users-and-groups-with-scim-using-the-rest-api',
  credentialLabel: 'Setup-user token with scim:enterprise scope',
  fields: [
    {
      key: 'enterprise',
      label: 'Enterprise slug',
      default: '',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
