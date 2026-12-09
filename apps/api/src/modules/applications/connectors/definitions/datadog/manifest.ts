import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'datadog',
  label: 'Datadog',
  parent: 'scim',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'SCIM organization users and managed teams. Requires an eligible plan and SCIM key permissions.',
  documentation: 'https://docs.datadoghq.com/api/latest/scim/',
  credentialLabel: 'SCIM service-account application key',
  fields: [
    {
      key: 'site',
      label: 'Datadog site',
      default: 'datadoghq.com',
      immutable: true,
      choices: [
        {
          value: 'datadoghq.com',
          label: 'datadoghq.com',
        },
        {
          value: 'datadoghq.eu',
          label: 'datadoghq.eu',
        },
        {
          value: 'us3.datadoghq.com',
          label: 'us3.datadoghq.com',
        },
        {
          value: 'us5.datadoghq.com',
          label: 'us5.datadoghq.com',
        },
        {
          value: 'ap1.datadoghq.com',
          label: 'ap1.datadoghq.com',
        },
        {
          value: 'ap2.datadoghq.com',
          label: 'ap2.datadoghq.com',
        },
        {
          value: 'uk1.datadoghq.com',
          label: 'uk1.datadoghq.com',
        },
        {
          value: 'ddog-gov.com',
          label: 'ddog-gov.com',
        },
        {
          value: 'us2.ddog-gov.com',
          label: 'us2.ddog-gov.com',
        },
      ],
    },
  ],
  actions: ['aggregate', 'create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
