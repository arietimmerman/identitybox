import { fail, object, keys, string } from '../../configuration.validation';
import { validateObjectTypes } from '../../object-types.config';
import {
  validateRemoteConfig,
  type NamedConnection,
  type WebServicesConfig,
} from '../../remote-config';
import type { ApplicationObjectTypes } from '../../../../../contracts/application-object-types';
export type CsvConfig = {
  objectTypes?: ApplicationObjectTypes;
  accountTypeColumn?: string;
  entitlementColumns?: { type: string; column: string; separator: string }[];
  provisioning?: WebServicesConfig;
  delimiter: string;
  idColumn: string;
  usernameColumn: string;
  statusColumn?: string;
  activeValue?: string;
  groupsColumn?: string;
  groupSeparator?: string;
};

export function validateConfiguration(config: unknown): asserts config is CsvConfig {
  if (!object(config)) fail('Connector configuration must be an object');

  keys(config, [
    'objectTypes',
    'accountTypeColumn',
    'entitlementColumns',
    'provisioning',
    'delimiter',
    'idColumn',
    'usernameColumn',
    'statusColumn',
    'activeValue',
    'groupsColumn',
    'groupSeparator',
  ]);
  if (config.objectTypes !== undefined)
    validateObjectTypes(
      config.objectTypes,
      object(config.provisioning) ? (config.provisioning.baseUrl as string) : undefined,
      false,
      object(config.provisioning)
        ? (config.provisioning.connections as Record<string, NamedConnection>)
        : undefined,
    );
  if (config.accountTypeColumn !== undefined)
    string(config.accountTypeColumn, 'account type column');
  if (config.entitlementColumns !== undefined) {
    if (!Array.isArray(config.entitlementColumns) || config.entitlementColumns.length > 50)
      fail('Invalid entitlement columns');
    const types = new Set<string>();
    for (const entry of config.entitlementColumns) {
      if (!object(entry)) fail('Invalid entitlement column');
      keys(entry, ['type', 'column', 'separator']);
      string(entry.type, 'entitlement type');
      string(entry.column, 'entitlement column');
      string(entry.separator, 'separator');
      if (types.has(entry.type as string)) fail('Configure one column per entitlement type');
      types.add(entry.type as string);
    }
  }
  if (config.provisioning !== undefined) validateRemoteConfig('webservices', config.provisioning);
  if (typeof config.delimiter !== 'string' || ![',', ';', '\t', '|'].includes(config.delimiter))
    fail('Choose comma, semicolon, tab or pipe as delimiter');
  string(config.idColumn, 'ID column');
  string(config.usernameColumn, 'username column');
  if (config.statusColumn !== undefined) {
    string(config.statusColumn, 'status column');
    string(config.activeValue, 'active value');
  }
  if (config.groupsColumn !== undefined) {
    string(config.groupsColumn, 'groups column');
    string(config.groupSeparator, 'group separator');
  }
}
