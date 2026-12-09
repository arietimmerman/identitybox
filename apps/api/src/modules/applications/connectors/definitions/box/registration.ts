import { defineConnector } from '../../connector-registration';
import { validateSettingsConfig } from '../validation';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
import { BoxConnector } from './connector';
function validateConfiguration(value: unknown): asserts value is SettingsConfig {
  validateSettingsConfig(manifest.id, value);
  BoxConnector.validateSettings(value);
}
export const registration = defineConnector(
  manifest,
  validateConfiguration,
  (config, context) => new BoxConnector(config, context),
);
