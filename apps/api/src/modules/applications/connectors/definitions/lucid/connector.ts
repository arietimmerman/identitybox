import type { ConnectorContext } from '../../basic.connector';
import { providerEndpoint } from '../directory-api';
import { ManagedScimConnector } from '../managed-scim.connector';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class LucidConnector extends ManagedScimConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^users\.lucid\.app$/, /^\/scim\/v2\/?$/);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    LucidConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl, {
      blockedAccountAttributes: ['password'],
      groupDetails: true,
      patchAttributesAsObject: true,
    });
  }
}
