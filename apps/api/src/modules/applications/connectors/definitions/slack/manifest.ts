import type { ConnectorManifest } from '../types';
export const manifest = {
  editor: 'settings',
  parent: 'scim',
  id: 'slack',
  label: 'Slack',
  description:
    'Manage workspace users and groups through SCIM v2. Requires a Slack plan and admin token with SCIM access.',
  documentation: 'https://docs.slack.dev/reference/scim-api/',
  credentialLabel: 'SCIM OAuth token',
  fields: [
    {
      key: 'baseUrl',
      label: 'SCIM v2 endpoint',
      default: 'https://api.slack.com/scim/v2',
      placeholder: '',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
