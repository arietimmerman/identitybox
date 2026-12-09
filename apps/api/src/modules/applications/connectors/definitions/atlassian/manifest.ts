import type { ConnectorManifest } from '../types';
export const manifest = {
  editor: 'settings',
  parent: 'scim',
  id: 'atlassian',
  label: 'Atlassian Cloud',
  description:
    'Manage users and groups in an Atlassian provisioning directory. Requires Atlassian Guard and directory provisioning credentials.',
  documentation: 'https://developer.atlassian.com/cloud/admin/user-provisioning/rest/intro/',
  credentialLabel: 'Directory API key',
  fields: [
    {
      key: 'directoryId',
      label: 'Directory ID',
      default: '',
      placeholder: '',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
