import type { ConnectorManifest } from '../types';
export const manifest = {
  editor: 'settings',
  parent: 'webservices',
  id: 'workday',
  label: 'Workday',
  description:
    'Read employee data from a complete, web-service-enabled custom report. Include inactive workers.',
  documentation:
    'https://developer.workday.com/documentation/hto1529968349582/ConceptReportsasaServiceRaaS',
  credentialLabel: 'Integration user password',
  fields: [
    {
      key: 'baseUrl',
      label: 'Report directory URL',
      default: '',
      placeholder: 'https://wd2-impl-services1.workday.com/ccx/service/customreport2/tenant/owner',
      immutable: true,
    },
    {
      key: 'report',
      label: 'Report name',
      default: 'Workers',
      placeholder: '',
      immutable: true,
    },
    {
      key: 'username',
      label: 'Integration username',
      default: '',
      placeholder: '',
      immutable: false,
    },
    {
      key: 'idAttribute',
      label: 'Stable worker ID field',
      default: 'Employee_ID',
      placeholder: '',
      immutable: true,
    },
    {
      key: 'usernameAttribute',
      label: 'Username field',
      default: 'User_Name',
      placeholder: '',
      immutable: false,
    },
    {
      key: 'statusAttribute',
      label: 'Status field',
      default: 'Active',
      placeholder: '',
      immutable: false,
    },
    {
      key: 'activeValue',
      label: 'Value meaning active',
      default: '1',
      placeholder: '',
      immutable: false,
    },
  ],
  actions: ['aggregate'],
} as const satisfies ConnectorManifest;
