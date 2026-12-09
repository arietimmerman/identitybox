import { defineConnector } from '../../connector-registration';
import { manifest } from './manifest';
import { ScimConnector } from './connector';
import { validateRemoteConfig, type ScimConfig } from '../../remote-config';
function validateConfiguration(value: unknown): asserts value is ScimConfig {
  validateRemoteConfig('scim', value);
}
export const registration = defineConnector(
  manifest,
  validateConfiguration,
  (config, context) => new ScimConnector(config, context),
);
