import { BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import { ManagedScimConnector } from '../managed-scim.connector';
import { providerEndpoint } from '../directory-api';
import { expandAccountMappings } from '../mapped-attributes';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class TableauCloudConnector extends ManagedScimConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(
      c.settings.baseUrl,
      /^(scim|[a-z0-9-]+)\.online\.tableau\.com$/,
      /^\/pods\/[a-z0-9-]+\/sites\/[a-z0-9-]+\/scim\/v2\/?$/,
    );
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    TableauCloudConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl, {
      groupDetails: true,
      removeByValue: true,
      patchAttributesAsObject: true,
    });
  }
  override async provision(c: ProvisionCommand) {
    const attributes = expandAccountMappings(c.attributes);
    const allowed =
      c.action === 'create' ? ['userName', 'siteRoles', 'active'] : ['siteRoles', 'active'];
    if (Object.keys(attributes).some((k) => !allowed.includes(k)))
      throw new BadRequestException(
        'Tableau accepts userName on create and siteRoles/active; other fields are ignored by the provider',
      );
    return super.provision(c);
  }
}
