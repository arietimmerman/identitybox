import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'freshservice',
  label: 'Freshservice',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Agents, agent groups and direct memberships. Requesters, lifecycle suspension, deletion and group writes are outside this connector.',
  documentation: 'https://api.freshservice.com/',
  credentialLabel: 'Administrator API key',
  credentialInstructions:
    'Use an administrator credential scoped to the documented inventory and enabled write operations. Store it as the application credential or an approved vault reference. Access tokens must be rotated before expiry; this connector does not refresh them.',
  configurationHelp: {
    setup:
      'Use an administrator API key and set the group workspace ID. Agents are account-scoped; groups are workspace-scoped.',
    requiredCreateAttributes: ['email', 'first_name'],
    scope:
      'Ordinary Freshservice agents and ordinary members; not MSP client onboarding, requesters, observers, leaders or pending memberships.',
  },
  fields: [
    { key: 'workspaceId', label: 'Group workspace ID', default: '1', immutable: true },
    {
      key: 'baseUrl',
      label: 'Freshservice instance URL',
      default: 'https://example.freshservice.com',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update'],
} as const satisfies ConnectorManifest;
