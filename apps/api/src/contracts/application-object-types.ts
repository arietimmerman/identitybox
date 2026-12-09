import type { AuthoritativeSourceConfig } from '../modules/applications/authoritative-source.types';
import type { RemoteAction, WebOperation } from '../modules/applications/connectors/remote-config';
import type { CorrelationConfig } from '../modules/applications/correlation.types';
import type { AccountSchemaAttribute } from './account-schema';

/** Stable keys identify source object classes; labels may change freely. */
export type ApplicationObjectType = {
  key: string;
  /** Manually configured entitlement attributes, stored with the connector type. */
  schema?: AccountSchemaAttribute[];
  label: string;
  collection?: 'entra-service-principals' | 'entra-directory-roles' | 'entra-licenses';
  /** Additional remote collection. Uses the application's connection and credential. */
  operations?: Partial<Record<RemoteAction, WebOperation>>;
  /** Opt in to automatic person correlation. Manual correlation is always available. */
  correlate?: boolean;
  accountKind?: 'personal' | 'service' | 'shared';
  /** Empty or omitted permits all configured identity types. */
  identityTypes?: string[];
  identitySource?: AuthoritativeSourceConfig;
  correlation?: CorrelationConfig;
  /** Entitlements can restrict which native account classes receive access. */
  accountTypes?: string[];
  /** Membership operations may differ for each receiving account class. */
  accountOperations?: Record<string, Partial<Record<'assign' | 'unassign', WebOperation>>>;
};
export type ApplicationObjectTypes = {
  accounts: ApplicationObjectType[];
  entitlements: ApplicationObjectType[];
};
export function objectTypes(config: {
  objectTypes?: ApplicationObjectTypes;
}): ApplicationObjectTypes {
  return (
    config.objectTypes ?? {
      accounts: [{ key: 'user', label: 'User accounts', correlate: true }],
      entitlements: [{ key: 'group', label: 'Groups' }],
    }
  );
}
export function accountAcceptsIdentity(
  config: { objectTypes?: ApplicationObjectTypes },
  accountType: string,
  identityType: string,
): boolean {
  const type = objectTypes(config).accounts.find((t) => t.key === accountType);
  return !!type && (!type.identityTypes?.length || type.identityTypes.includes(identityType));
}
export function entitlementAcceptsAccount(
  config: { objectTypes?: ApplicationObjectTypes },
  entitlementType: string,
  accountType: string,
): boolean {
  const types = objectTypes(config);
  const entitlement = types.entitlements.find((t) => t.key === entitlementType);
  return (
    !!entitlement &&
    types.accounts.some((t) => t.key === accountType) &&
    (!entitlement.accountTypes?.length || entitlement.accountTypes.includes(accountType))
  );
}
export const objectTypeKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value);
export const sourceKey = (type: string, id: string) => JSON.stringify([type, id]);
export const accountKey = (account: { accountType?: string; externalId: string }) =>
  sourceKey(account.accountType ?? 'user', account.externalId);
