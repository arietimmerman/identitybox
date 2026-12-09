import type { ConnectorContext } from '../../basic.connector';
import { providerEndpoint } from '../directory-api';
import { ManagedScimConnector } from '../managed-scim.connector';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class KeeperConnector extends ManagedScimConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(
      c.settings.baseUrl,
      /^keepersecurity\.(com|eu|com\.au|ca|jp)$/,
      /^\/api\/rest\/scim\/v2\/[0-9]+\/?$/,
    );
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    KeeperConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl, {
      blockedAccountAttributes: ['password'],
      groupDetails: true,
      patchAttributesAsObject: true,
    });
  }
}
