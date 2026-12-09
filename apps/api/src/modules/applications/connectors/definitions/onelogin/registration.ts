import { defineConnector } from '../../connector-registration';
import type { SettingsConfig } from '../types';
import { validateSettingsConfig } from '../validation';
import { OneloginConnector } from './connector';
import { manifest } from './manifest';
function validate(value: unknown): asserts value is SettingsConfig {
  validateSettingsConfig(manifest.id, value);
  OneloginConnector.validateSettings(value);
}
export const registration = defineConnector(
  manifest,
  validate,
  (config, context) => new OneloginConnector(config, context),
);
