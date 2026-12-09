import { definitionMetadata } from '../../connector-registration';
import { manifest } from './manifest';
import { scimConfiguration } from '../../../../../contracts/connector-configuration';
import { validateRemoteConfig } from '../../remote-config';
import { ConnectorContext, ConnectorDefinition } from '../../basic.connector';
import { ScimConfig, WebServicesConfig } from '../../remote-config';
import { WebServicesConnector } from '../webservices/connector';

export const scimDefinition: ConnectorDefinition = definitionMetadata(manifest);

export function scimWebServices(config: ScimConfig): WebServicesConfig {
  validateRemoteConfig('scim', config);
  return scimConfiguration(config);
}

export class ScimConnector extends WebServicesConnector {
  override readonly definition = scimDefinition;
  constructor(config: ScimConfig, context: ConnectorContext) {
    super(scimWebServices(config), context);
  }
}
