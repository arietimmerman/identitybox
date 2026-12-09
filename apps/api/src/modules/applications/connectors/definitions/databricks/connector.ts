import type { ConnectorContext } from '../../basic.connector';
import { providerEndpoint } from '../directory-api';
import { ManagedScimConnector } from '../managed-scim.connector';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class DatabricksConnector extends ManagedScimConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(
      c.settings.baseUrl,
      /^accounts\.(cloud\.databricks\.com|azuredatabricks\.net|gcp\.databricks\.com)$/,
      /^\/api\/2\.[01]\/accounts\/[a-zA-Z0-9-]+\/scim\/v2\/?$/,
    );
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    DatabricksConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl, {
      blockedAccountAttributes: ['password'],
      groupDetails: true,
      patchAttributesAsObject: true,
    });
  }
}
