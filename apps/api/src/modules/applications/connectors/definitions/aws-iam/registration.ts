import { defineConnector } from '../../connector-registration';
import type { SettingsConfig } from '../types';
import { validateSettingsConfig } from '../validation';
import { AwsIamConnector } from './connector';
import { manifest } from './manifest';
function validate(value: unknown): asserts value is SettingsConfig {
  validateSettingsConfig(manifest.id, value);
  AwsIamConnector.validateSettings(value);
}
export const registration = defineConnector(
  manifest,
  validate,
  (config, context) => new AwsIamConnector(config, context),
);
