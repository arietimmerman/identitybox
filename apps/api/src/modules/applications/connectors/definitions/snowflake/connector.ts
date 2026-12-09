import type { ConnectorContext } from '../../basic.connector';
import { ManagedScimConnector } from '../managed-scim.connector';
import { providerEndpoint } from '../directory-api';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class SnowflakeConnector extends ManagedScimConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(
      c.settings.baseUrl,
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.snowflakecomputing\.com$/,
      /^\/scim\/v2\/?$/,
    );
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    SnowflakeConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl, {
      movingTotal: true,
      patchAttributesAsObject: true,
      groupDetails: true,
    });
  }
}
