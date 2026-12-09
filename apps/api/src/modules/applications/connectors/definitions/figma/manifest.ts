import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'figma',
  label: 'Figma',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description: 'SCIM-managed organization users and groups; group assignment can allocate seats.',
  documentation: 'https://developers.figma.com/docs/rest-api/scim-endpoints/',
  credentialLabel: 'SCIM API token',
  fields: [
    {
      key: 'tenantId',
      label: 'Figma tenant ID',
      default: '',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
