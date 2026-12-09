import { defineConnector } from '../../connector-registration';
import { manifest } from './manifest';
import { CsvConnector } from './connector';
import { validateConfiguration } from './configuration';
export const registration = defineConnector(
  manifest,
  validateConfiguration,
  (config, context) => new CsvConnector(config, context),
);
