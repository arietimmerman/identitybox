import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'webex',
  label: 'Cisco Webex',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'Organization people and directly assigned licenses. Licenses are read-only entitlements; messaging teams and groups are outside this connector.',
  documentation: 'https://developer.webex.com/docs/api/v1/people',
  credentialLabel: 'Organization administrator OAuth access token',
  credentialInstructions:
    'Use an administrator credential scoped to the documented inventory and enabled write operations. Store it as the application credential or an approved vault reference. Access tokens must be rotated before expiry; this connector does not refresh them.',
  configurationHelp: {
    setup:
      'Use an organization administrator token with spark-admin:people_read and spark-admin:licenses_read; writes need spark-admin:people_write.',
    requiredCreateAttributes: ['emails'],
    scope:
      'People and read-only licenses for the configured organization. Teams and rooms are excluded.',
  },
  fields: [
    {
      key: 'organizationId',
      label: 'Organization ID',
      default: '',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable'],
} as const satisfies ConnectorManifest;
