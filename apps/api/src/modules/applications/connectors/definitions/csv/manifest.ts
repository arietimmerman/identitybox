import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'csv',
  label: 'Delimited file (CSV)',
  parent: 'basic',
  editor: 'csv',
  description: 'Import a delimited file, optionally with API write-back.',
  documentation: '',
  selectable: true,
  credentialLabel: 'Application credential',
  fields: [],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
