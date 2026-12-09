import { PresetScimConnector, identifier } from '../scim-preset';
import type { SettingsConfig } from '../types';
import type { ConnectorContext } from '../../basic.connector';
import { manifest } from './manifest';
export class AtlassianConnector extends PresetScimConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    super(
      manifest,
      config,
      context,
      `https://api.atlassian.com/scim/directory/${identifier(config.settings.directoryId)}`,
    );
  }
}
