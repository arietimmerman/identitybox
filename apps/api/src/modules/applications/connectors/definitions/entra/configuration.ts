import { fail, object, keys } from '../../configuration.validation';
import { validateObjectTypes } from '../../object-types.config';
import {
  validateNamedConnections,
  validateWebOperations,
  type NamedConnection,
  type WebServicesConfig,
} from '../../remote-config';
import type { ApplicationObjectTypes } from '../../../../../contracts/application-object-types';
export type EntraConfig = {
  connections?: Record<string, NamedConnection>;
  objectTypes?: ApplicationObjectTypes;
  operations?: WebServicesConfig['operations'];
  workloadIdentity?: string;
  directoryId: string;
  clientId: string;
  userProperties: string[];
  groupProperties: string[];
};

export function validateConfiguration(config: unknown): asserts config is EntraConfig {
  if (!object(config)) fail('Connector configuration must be an object');

  keys(config, [
    'workloadIdentity',
    'directoryId',
    'connections',
    'clientId',
    'userProperties',
    'groupProperties',
    'operations',
    'objectTypes',
  ]);
  if (
    config.workloadIdentity !== undefined &&
    (typeof config.workloadIdentity !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(config.workloadIdentity))
  )
    fail('Invalid workload identity alias');
  if (config.objectTypes !== undefined)
    validateObjectTypes(
      config.objectTypes,
      'https://graph.microsoft.com/v1.0',
      true,
      config.connections as Record<string, NamedConnection>,
    );
  validateNamedConnections(config.connections);
  if (config.operations !== undefined)
    validateWebOperations(
      'https://graph.microsoft.com/v1.0',
      config.operations,
      config.connections as Record<string, NamedConnection>,
    );
  for (const field of ['directoryId', 'clientId'])
    if (
      typeof config[field] !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(config[field])
    )
      fail(`Invalid Entra ${field}`);
  for (const field of ['userProperties', 'groupProperties']) {
    if (
      !Array.isArray(config[field]) ||
      config[field].length > 80 ||
      config[field].some(
        (p: unknown) => typeof p !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,199}$/.test(p),
      )
    )
      fail(`Invalid ${field}`);
  }
}
