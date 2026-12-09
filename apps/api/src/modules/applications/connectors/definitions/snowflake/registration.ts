import { defineConnector } from '../../connector-registration';
import { validateSettingsConfig } from '../validation';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
import { SnowflakeConnector } from './connector';
function validateConfiguration(value: unknown): asserts value is SettingsConfig {
  validateSettingsConfig(manifest.id, value);
  SnowflakeConnector.validateSettings(value);
}
export const registration = defineConnector(
  manifest,
  validateConfiguration,
  (config, context) => new SnowflakeConnector(config, context),
);
