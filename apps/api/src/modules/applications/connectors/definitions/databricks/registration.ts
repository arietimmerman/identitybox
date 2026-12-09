import { defineConnector } from '../../connector-registration';
import type { SettingsConfig } from '../types';
import { validateSettingsConfig } from '../validation';
import { DatabricksConnector } from './connector';
import { manifest } from './manifest';
function validate(value: unknown): asserts value is SettingsConfig {
  validateSettingsConfig(manifest.id, value);
  DatabricksConnector.validateSettings(value);
}
export const registration = defineConnector(
  manifest,
  validate,
  (config, context) => new DatabricksConnector(config, context),
);
