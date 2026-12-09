import { BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ConnectorDefinition } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { HttpSourceConnector, account, nextPage, rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';

export class AzureDevOpsConnector extends HttpSourceConnector {
  override readonly definition: ConnectorDefinition = {
    id: 'azure-devops',
    version: 1,
    parent: { id: 'webservices', version: 1 },
    label: manifest.label,
  };
  constructor(config: SettingsConfig, context: ConnectorContext) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}$/.test(config.settings.organization))
      throw new BadRequestException('Invalid Azure DevOps organization');
    super(config, context, {
      baseUrl: `https://vssps.dev.azure.com/${config.settings.organization}/_apis/graph`,
      auth: 'basic',
      username: 'identitybox',
    });
  }
  protected async *read(
    sample: boolean,
    get: Parameters<HttpSourceConnector['read']>[1],
  ): AsyncGenerator<InventoryBatch> {
    const collection = async function* (resource: string) {
      const seen = new Set<string>();
      let cursor: string | undefined;
      do {
        const response = await get(
          `${resource}?api-version=7.1-preview.1${cursor ? `&continuationToken=${encodeURIComponent(cursor)}` : ''}`,
        );
        yield* rows((response.body as { value: unknown })?.value);
        cursor = nextPage(response.headers['x-ms-continuationtoken'], seen);
        if (sample) break;
      } while (cursor);
    };
    for await (const row of collection('users')) {
      const user = account(
        row,
        row.descriptor,
        row.principalName || row.mailAddress || row.descriptor,
      );
      yield { accounts: [user], authorizations: [], memberships: [] };
      if (sample) continue;
      const response = await get(
        `memberships/${encodeURIComponent(user.externalId)}?direction=up&depth=1&api-version=7.1-preview.1`,
      );
      for (const member of rows((response.body as { value: unknown })?.value))
        yield {
          accounts: [],
          authorizations: [],
          memberships: [
            {
              account: user.externalId,
              authorization: member.containerDescriptor,
              skipUnknownAuthorization: true,
            },
          ],
        };
    }
    if (sample) return;
    for await (const row of collection('groups'))
      yield {
        accounts: [],
        authorizations: [
          {
            externalId: row.descriptor,
            name: row.displayName || row.principalName || row.descriptor,
            kind: 'group',
            attributes: row,
          },
        ],
        memberships: [],
      };
  }
}
