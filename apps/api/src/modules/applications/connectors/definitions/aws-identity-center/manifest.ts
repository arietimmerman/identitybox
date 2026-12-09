import type { ConnectorManifest } from '../types';
export const manifest = {
  editor: 'settings',
  parent: 'scim',
  id: 'aws-identity-center',
  label: 'AWS IAM Identity Center',
  description:
    'Manage Identity Center users and groups through SCIM. Does not manage IAM users, policies or permission sets.',
  documentation: 'https://docs.aws.amazon.com/singlesignon/latest/developerguide/what-is-scim.html',
  credentialLabel: 'SCIM access token',
  fields: [
    {
      key: 'baseUrl',
      label: 'SCIM endpoint',
      default: '',
      placeholder: 'https://scim.us-east-1.amazonaws.com/example/scim/v2',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
