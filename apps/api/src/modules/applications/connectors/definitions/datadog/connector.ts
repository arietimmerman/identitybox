import { BadRequestException } from '@nestjs/common';
import { ManagedScimConnector } from '../managed-scim.connector';
import type { SettingsConfig } from '../types';
import type { ConnectorContext } from '../../basic.connector';
import { manifest } from './manifest';
const sites = new Set([
  'datadoghq.com',
  'datadoghq.eu',
  'us3.datadoghq.com',
  'us5.datadoghq.com',
  'ap1.datadoghq.com',
  'ap2.datadoghq.com',
  'uk1.datadoghq.com',
  'ddog-gov.com',
  'us2.ddog-gov.com',
]);
export class DatadogConnector extends ManagedScimConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    if (!sites.has(config.settings.site))
      throw new BadRequestException('Choose a supported Datadog site');
    super(manifest, config, context, `https://api.${config.settings.site}/api/v2/scim`, {
      groupDetails: true,
    });
  }
}
