import type { ConnectorContext } from '../../basic.connector';
import { providerEndpoint } from '../directory-api';
import { ManagedScimConnector } from '../managed-scim.connector';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class NewRelicConnector extends ManagedScimConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(
      c.settings.baseUrl,
      /^scim-provisioning\.service\.(eu\.)?newrelic\.com$/,
      /^\/scim\/v2\/?$/,
    );
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    NewRelicConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl, {
      blockedAccountAttributes: ['password'],
      groupDetails: true,
      patchAttributesAsObject: true,
    });
  }
}
