import type { AccountSchema } from './account-schema';

/** Inventory fields plus the connector's writable login email. Identity links are read-only. */
export const platformAccountSchema: AccountSchema = [
  {
    accountType: 'user',
    attributes: [
      { path: ['externalId'], label: 'Login account ID', dataType: 'string', multiValued: false },
      { path: ['username'], label: 'Login email', dataType: 'string', multiValued: false },
      { path: ['status'], label: 'Account status', dataType: 'string', multiValued: false },
      {
        path: ['attributes', 'identityId'],
        label: 'Governed identity ID',
        dataType: 'string',
        multiValued: false,
      },
      {
        path: ['attributes', 'platformEmail'],
        label: 'Login email',
        dataType: 'string',
        multiValued: false,
      },
    ],
  },
];
