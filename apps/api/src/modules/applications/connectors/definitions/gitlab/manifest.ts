import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'gitlab',
  label: 'GitLab',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Self-managed/Dedicated instance users and direct group memberships. Full lifecycle requires an instance administrator; GitLab.com group SCIM alone cannot provide it.',
  documentation: 'https://docs.gitlab.com/api/users/',
  credentialLabel: 'Instance administrator API token',
  fields: [
    {
      key: 'baseUrl',
      label: 'GitLab instance URL',
      default: '',
      immutable: true,
      placeholder: 'https://gitlab.example.com',
    },
    {
      key: 'accessLevel',
      label: 'Group membership access level',
      default: '30',
      immutable: false,
      choices: [
        {
          value: '10',
          label: 'Guest',
        },
        {
          value: '15',
          label: 'Planner',
        },
        {
          value: '20',
          label: 'Reporter',
        },
        {
          value: '30',
          label: 'Developer',
        },
        {
          value: '40',
          label: 'Maintainer',
        },
        {
          value: '50',
          label: 'Owner',
        },
      ],
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
