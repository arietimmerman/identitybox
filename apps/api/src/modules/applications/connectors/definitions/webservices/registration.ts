import { defineConnector } from '../../connector-registration';
import { manifest } from './manifest';
import { WebServicesConnector } from './connector';
import { validateRemoteConfig, type WebServicesConfig } from '../../remote-config';
function validateConfiguration(value: unknown): asserts value is WebServicesConfig {
  validateRemoteConfig('webservices', value);
}
export const registration = defineConnector(
  manifest,
  validateConfiguration,
  (config, context) => new WebServicesConnector(config, context),
);
