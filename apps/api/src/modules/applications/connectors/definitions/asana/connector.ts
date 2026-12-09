import { BadRequestException } from '@nestjs/common';
import type { ProvisionCommand } from '../../basic.connector';
import { ManagedScimConnector } from '../managed-scim.connector';
import type { SettingsConfig } from '../types';
import type { ConnectorContext } from '../../basic.connector';
import { manifest } from './manifest';
export class AsanaConnector extends ManagedScimConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    super(manifest, config, context, 'https://app.asana.com/api/1.0/scim', {
      cursorPagination: true,
      groupDetails: true,
    });
  }
  override async provision(command: ProvisionCommand) {
    if (command.action === 'update' && command.attributes?.active === true)
      throw new BadRequestException('Asana does not support reactivation through SCIM');
    return super.provision(command);
  }
}
