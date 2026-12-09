import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'pagerduty',
  label: 'PagerDuty',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description: 'Users, teams and direct memberships; excludes schedules and escalation policies.',
  documentation: 'https://docs.pagerduty.com/developer/api-concepts',
  credentialLabel: 'PagerDuty REST API token',
  credentialMultiline: false,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope: 'Users, teams and direct memberships; excludes schedules and escalation policies.',
    setup:
      'Use a REST API token with permission to list all governed users, teams and team members, plus team membership writes if enabled. Account creation, notification rules and escalation policies are excluded. Explicit team membership writes use team/users endpoints. US and EU API endpoints are supported.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://api.pagerduty.com',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
