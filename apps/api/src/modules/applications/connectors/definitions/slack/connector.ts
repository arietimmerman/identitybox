import { BadRequestException } from '@nestjs/common';
import { PresetScimConnector } from '../scim-preset';
import type { SettingsConfig } from '../types';
import type { ConnectorContext } from '../../basic.connector';
import { manifest } from './manifest';
export class SlackConnector extends PresetScimConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    if (config.settings.baseUrl !== 'https://api.slack.com/scim/v2')
      throw new BadRequestException('Use the Slack SCIM v2 endpoint');
    super(manifest, config, context, config.settings.baseUrl);
  }
}
