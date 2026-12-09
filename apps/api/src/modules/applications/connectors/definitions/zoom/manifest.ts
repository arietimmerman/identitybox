import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'zoom',
  label: 'Zoom',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  operationNotes: {
    delete:
      'Disassociates the user from this Zoom account; it does not permanently erase the global Zoom account.',
  },
  description:
    'Account users and user groups using a server-to-server OAuth app with user/group admin scopes.',
  documentation: 'https://developers.zoom.us/docs/api/users/',
  credentialLabel: 'Server-to-server OAuth client secret',
  fields: [
    {
      key: 'accountId',
      label: 'Zoom account ID',
      default: '',
      immutable: true,
    },
    {
      key: 'clientId',
      label: 'OAuth client ID',
      default: '',
      immutable: false,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
