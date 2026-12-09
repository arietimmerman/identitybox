import { EntraFederationOperations } from './federation.operations';
import { defineConnector } from '../../connector-registration';
import { manifest } from './manifest';
import { EntraConnector } from './connector';
import { validateConfiguration } from './configuration';
export const registration = defineConnector(
  manifest,
  validateConfiguration,
  (config, context) => new EntraConnector(config, context),
  { operations: [EntraFederationOperations] },
);
