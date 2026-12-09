import { defineConnector } from '../../connector-registration';
import { manifest } from './manifest';
import { PlatformConnector } from './connector';
import { fail, object, keys } from '../../configuration.validation';
function validateConfiguration(value: unknown): asserts value is Record<string, never> {
  if (!object(value)) fail('Connector configuration must be an object');
  keys(value, []);
}
export const registration = defineConnector(
  manifest,
  validateConfiguration,
  (config, context) => new PlatformConnector(context),
);
