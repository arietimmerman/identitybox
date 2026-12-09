import { ManagedScimConnector } from '../managed-scim.connector';
import { identifier } from '../scim-preset';
import type { SettingsConfig } from '../types';
import type { ConnectorContext } from '../../basic.connector';
import { manifest } from './manifest';
export class FigmaConnector extends ManagedScimConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    super(
      manifest,
      config,
      context,
      `https://www.figma.com/scim/v2/${identifier(config.settings.tenantId)}`,
      {},
    );
  }
}
