import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'okta',
  label: 'Okta',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Organization users and direct memberships in Okta-managed groups; disable suspends access while preserving assignments.',
  documentation: 'https://developer.okta.com/docs/reference/core-okta-api/',
  credentialLabel: 'API token, or OAuth private-key JSON',
  fields: [
    {
      key: 'baseUrl',
      label: 'Okta organization URL',
      default: '',
      immutable: true,
      placeholder: 'https://example.okta.com',
    },
    {
      key: 'authMode',
      label: 'Authentication',
      default: 'api-token',
      immutable: false,
      choices: [
        {
          value: 'api-token',
          label: 'API token (SSWS)',
        },
        {
          value: 'oauth2',
          label: 'Scoped OAuth service app',
        },
      ],
    },
    {
      key: 'clientId',
      label: 'OAuth client ID',
      default: '',
      immutable: false,
      optional: true,
      when: {
        key: 'authMode',
        value: 'oauth2',
      },
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
  credentialMultiline: true,
  credentialHelp:
    'For OAuth paste {"privateKey":"PKCS#8 PEM with escaped newlines","keyId":"registered-key-id"}. API-token mode accepts the raw SSWS token. Never put private keys in connection settings.',
} as const satisfies ConnectorManifest;
