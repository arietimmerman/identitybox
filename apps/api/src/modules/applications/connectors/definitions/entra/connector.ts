import { entraConfiguration } from './web-configuration';
import { definitionMetadata } from '../../connector-registration';
import { manifest } from './manifest';

import { ConnectorContext, ConnectorDefinition } from '../../basic.connector';
import { type EntraConfig, validateConfiguration } from './configuration';
import { WebServicesConfig } from '../../remote-config';
import { WebServicesConnector } from '../webservices/connector';

export const entraDefinition: ConnectorDefinition = definitionMetadata(manifest);

export function entraWebServices(config: EntraConfig): WebServicesConfig {
  validateConfiguration(config);
  return entraConfiguration(config);
}

export class EntraConnector extends WebServicesConnector {
  override readonly definition = entraDefinition;
  constructor(config: EntraConfig, context: ConnectorContext) {
    super(entraWebServices(config), context);
  }
}
