import type { ConnectorContext } from '../../basic.connector';
import { providerEndpoint } from '../directory-api';
import { ManagedScimConnector } from '../managed-scim.connector';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class DocusignConnector extends ManagedScimConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(
      c.settings.baseUrl,
      /^(?:[a-z0-9-]+\.)+docusign\.(com|net)$/,
      /^\/[a-zA-Z0-9/_.-]*scim[a-zA-Z0-9/_.-]*\/?$/,
    );
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    DocusignConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl, {
      blockedAccountAttributes: ['password'],
      groupDetails: true,
      patchAttributesAsObject: true,
    });
  }
}
