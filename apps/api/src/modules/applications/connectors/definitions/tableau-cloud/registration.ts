import { defineConnector } from '../../connector-registration';
import { validateSettingsConfig } from '../validation';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
import { TableauCloudConnector } from './connector';
function validateConfiguration(value: unknown): asserts value is SettingsConfig {
  validateSettingsConfig(manifest.id, value);
  TableauCloudConnector.validateSettings(value);
}
export const registration = defineConnector(
  manifest,
  validateConfiguration,
  (config, context) => new TableauCloudConnector(config, context),
);
