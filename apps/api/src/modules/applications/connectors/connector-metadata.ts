import type { Application } from '../application.entity';
import { createConnector } from './connectors.registry';

export function configurationMetadata(tenant: string, application: Application) {
  if (!application.connectorType) return {};
  return createConnector(application.connectorType, application.connectorConfig, {
    tenant,
    actor: 'configuration:read',
    secret: '',
  }).configurationMetadata({
    applicationId: application.id,
    applicationVersion: application.version,
  });
}
export function withConnectorMetadata<T extends Application>(tenant: string, application: T) {
  return { ...application, ...configurationMetadata(tenant, application) };
}
