import type { ConnectorManifest } from '../types';
export const manifest = {
  editor: 'settings',
  parent: 'webservices',
  id: 'bamboohr',
  label: 'BambooHR',
  description:
    'Import the employee roster with cursor pagination. API key permissions must include all governed employees and their status.',
  documentation: 'https://documentation.bamboohr.com/reference/list-employees',
  credentialLabel: 'API key',
  fields: [
    {
      key: 'company',
      label: 'Company subdomain',
      default: '',
      placeholder: 'example',
      immutable: true,
    },
  ],
  actions: ['aggregate'],
} as const satisfies ConnectorManifest;
