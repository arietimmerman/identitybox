import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'notion',
  label: 'Notion',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description: 'Enterprise workspace members and groups; guests are outside this directory.',
  documentation: 'https://www.notion.com/help/provision-users-and-groups-with-scim',
  credentialLabel: 'Workspace SCIM token',
  fields: [],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
