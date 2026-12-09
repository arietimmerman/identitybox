import { defineConnector } from '../../connector-registration';
import type { SettingsConfig } from '../types';
import { validateSettingsConfig } from '../validation';
import { JamfProConnector } from './connector';
import { manifest } from './manifest';
function validate(value: unknown): asserts value is SettingsConfig {
  validateSettingsConfig(manifest.id, value);
  JamfProConnector.validateSettings(value);
}
export const registration = defineConnector(
  manifest,
  validate,
  (config, context) => new JamfProConnector(config, context),
);
