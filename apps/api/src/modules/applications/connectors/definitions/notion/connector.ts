import { ManagedScimConnector } from '../managed-scim.connector';
import type { SettingsConfig } from '../types';
import type { ConnectorContext } from '../../basic.connector';
import { manifest } from './manifest';
export class NotionConnector extends ManagedScimConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    super(manifest, config, context, 'https://api.notion.com/scim/v2', {
      groupDetails: true,
      lookupAttribute: 'email',
    });
  }
}
