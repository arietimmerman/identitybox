import type { ConnectorContext, ConnectorDefinition } from '../basic.connector';
import { ScimConnector } from './scim/connector';
import type { SettingsConfig, ConnectorManifest } from './types';
import type { SettingsConnectorType } from './catalog';
import { BadRequestException } from '@nestjs/common';

export abstract class PresetScimConnector extends ScimConnector {
  override readonly definition: ConnectorDefinition;
  constructor(
    manifest: ConnectorManifest,
    config: SettingsConfig,
    context: ConnectorContext,
    baseUrl: string,
  ) {
    super(
      {
        baseUrl,
        auth: 'bearer',
        usersPath: 'Users',
        groupsPath: 'Groups',
        pageSize: 100,
        aggregateGroups: true,
        objectTypes: config.objectTypes,
      },
      context,
    );
    this.definition = {
      id: manifest.id as SettingsConnectorType,
      label: manifest.label,
      version: 1,
      parent: { id: 'scim', version: 1 },
    };
  }
}
export function identifier(value: string) {
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(value)) throw new BadRequestException('Invalid directory ID');
  return value;
}
