import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'miro',
  label: 'Miro',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description: 'Enterprise users and user groups; requires SAML/SCIM provisioning.',
  documentation: 'https://developers.miro.com/docs/scim',
  credentialLabel: 'SCIM API token',
  fields: [],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
