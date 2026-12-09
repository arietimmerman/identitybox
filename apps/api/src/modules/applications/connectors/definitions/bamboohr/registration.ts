import { defineConnector } from '../../connector-registration';
import { validateSettingsConfig } from '../validation';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
import { BambooHrConnector } from './connector';
function validateConfiguration(value: unknown): asserts value is SettingsConfig {
  validateSettingsConfig(manifest.id, value);
}
export const registration = defineConnector(
  manifest,
  validateConfiguration,
  (config, context) => new BambooHrConnector(config, context),
);
