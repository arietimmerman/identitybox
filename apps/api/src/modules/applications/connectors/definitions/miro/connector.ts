import { ManagedScimConnector } from '../managed-scim.connector';
import type { SettingsConfig } from '../types';
import type { ConnectorContext } from '../../basic.connector';
import { manifest } from './manifest';
export class MiroConnector extends ManagedScimConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    super(manifest, config, context, 'https://miro.com/api/v1/scim', {
      groupDetails: true,
      removeByValue: true,
    });
  }
}
