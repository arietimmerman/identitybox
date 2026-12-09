import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'scim',
  label: 'SCIM 2.0',
  parent: 'webservices',
  editor: 'remote',
  description: 'Manage accounts and groups through a SCIM v2 endpoint.',
  documentation: 'https://www.rfc-editor.org/rfc/rfc7644',
  selectable: true,
  credentialLabel: 'Application credential',
  fields: [],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
