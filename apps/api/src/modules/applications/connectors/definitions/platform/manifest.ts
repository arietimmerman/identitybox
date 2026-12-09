import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'platform',
  label: 'Identitybox platform',
  parent: 'basic',
  editor: 'platform',
  description: 'Govern tenant login accounts and platform permissions.',
  documentation: '',
  selectable: false,
  credentialLabel: 'Application credential',
  fields: [],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
