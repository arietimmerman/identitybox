import type { EntraConfig } from './configuration';
import type { WebServicesConfig } from '../../remote-config';

export function entraConfiguration(config: EntraConfig): WebServicesConfig {
  return {
    baseUrl: 'https://graph.microsoft.com/v1.0',
    auth: 'oauth2',
    oauth2: {
      tokenUrl: `https://login.microsoftonline.com/${config.directoryId}/oauth2/v2.0/token`,
      clientId: config.clientId,
      scope: 'https://graph.microsoft.com/.default',
    },
    objectTypes: config.objectTypes,
    connections: config.connections,
    operations: config.operations ?? {},
    protocol: {
      type: 'entra',
      ...(config.workloadIdentity !== undefined
        ? { workloadIdentity: config.workloadIdentity }
        : {}),
      version: 1,
      userProperties: config.userProperties,
      groupProperties: config.groupProperties,
    },
  };
}

export function entraSettings(config: WebServicesConfig): EntraConfig {
  if (config.protocol?.type !== 'entra' || !config.oauth2)
    throw new Error('Entra settings require the Entra protocol');
  return {
    ...(config.protocol.workloadIdentity !== undefined
      ? { workloadIdentity: config.protocol.workloadIdentity }
      : {}),
    directoryId: config.oauth2.tokenUrl.split('/')[3] ?? '',
    clientId: config.oauth2.clientId,
    userProperties: config.protocol.userProperties,
    groupProperties: config.protocol.groupProperties,
    operations: config.operations,
    objectTypes: config.objectTypes,
    connections: config.connections,
  };
}
