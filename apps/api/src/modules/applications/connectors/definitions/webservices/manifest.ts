import { setupMetadata, credentialInstructions } from '../entra/manifest';
import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'webservices',
  label: 'Web services',
  parent: 'basic',
  editor: 'remote',
  description: 'Configure HTTP operations and isolated request/response transforms.',
  documentation: '',
  selectable: true,
  configurationHelp: setupMetadata,
  credentialInstructions,
  credentialLabel: 'Application credential',
  fields: [],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
