import type { ConnectorContext, ConnectorDefinition } from '../../basic.connector';
import { HttpSourceConnector, account, nextPage, rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';

export class SuccessFactorsConnector extends HttpSourceConnector {
  override readonly definition: ConnectorDefinition = {
    id: 'successfactors',
    version: 1,
    parent: { id: 'webservices', version: 1 },
    label: manifest.label,
  };
  constructor(config: SettingsConfig, context: ConnectorContext) {
    super(config, context, {
      baseUrl: config.settings.baseUrl,
      auth: config.settings.username ? 'basic' : 'bearer',
      ...(config.settings.username ? { username: config.settings.username } : {}),
    });
  }
  protected async *read(sample: boolean, get: Parameters<HttpSourceConnector['read']>[1]) {
    const seen = new Set<string>();
    let path: string | undefined =
      'User?$format=json&paging=snapshot&customPageSize=100&$filter=status%20in%20%27t%27,%27f%27';
    while (path) {
      const { body } = await get(path);
      const d = (body as any)?.d;
      const accounts = rows(d?.results).map((row) =>
        account(
          row,
          row.userId,
          row.username || row.userId,
          row.status === 't' || row.status === 'active'
            ? 'active'
            : row.status === 'f' || row.status === 'inactive'
              ? 'disabled'
              : 'unknown',
        ),
      );
      yield { accounts, authorizations: [], memberships: [] };
      if (sample) break;
      path = nextPage(d.__next, seen);
    }
  }
}
