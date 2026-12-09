import { ManagedScimConnector } from '../managed-scim.connector';
import { identifier } from '../scim-preset';
import type { SettingsConfig } from '../types';
import type { ConnectorContext } from '../../basic.connector';
import { manifest } from './manifest';
export class GithubEnterpriseConnector extends ManagedScimConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    super(
      manifest,
      config,
      context,
      `https://api.github.com/scim/v2/enterprises/${identifier(config.settings.enterprise)}`,
      {
        groupDetails: true,
        removeByValue: true,
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10' },
      },
    );
  }
}
