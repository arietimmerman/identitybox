import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'asana',
  label: 'Asana',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Enterprise domain users and teams. Asana does not support reactivating deprovisioned users through SCIM.',
  documentation: 'https://developers.asana.com/docs/scim',
  credentialLabel: 'SCIM service-account token',
  fields: [],
  actions: ['aggregate', 'create', 'update', 'disable', 'delete', 'assign', 'unassign'],
  operationNotes: {
    enable:
      'Asana does not support SCIM reactivation. Reactivate through its administrator controls; the next aggregation observes the result.',
  },
} as const satisfies ConnectorManifest;
