import type { ConnectorManifest } from '../types';
export const manifest = {
  editor: 'settings',
  parent: 'webservices',
  id: 'azure-devops',
  label: 'Azure DevOps',
  description:
    'Import organization users, groups and direct memberships using a PAT with Graph read permissions.',
  documentation:
    'https://learn.microsoft.com/en-us/rest/api/azure/devops/graph/users/list?view=azure-devops-rest-7.1',
  credentialLabel: 'Personal access token',
  fields: [
    {
      key: 'organization',
      label: 'Organization',
      default: '',
      placeholder: 'example',
      immutable: true,
    },
  ],
  actions: ['aggregate'],
} as const satisfies ConnectorManifest;
