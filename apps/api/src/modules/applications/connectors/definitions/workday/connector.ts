import { BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ConnectorDefinition } from '../../basic.connector';
import { inventoryBatches } from '../../inventory-batches';
import { HttpSourceConnector, account, rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';

export class WorkdayConnector extends HttpSourceConnector {
  override readonly definition: ConnectorDefinition = {
    id: 'workday',
    version: 1,
    parent: { id: 'webservices', version: 1 },
    label: manifest.label,
  };
  constructor(config: SettingsConfig, context: ConnectorContext) {
    super(config, context, {
      baseUrl: config.settings.baseUrl,
      auth: 'basic',
      username: config.settings.username,
    });
    if (!/^[A-Za-z0-9_-]+$/.test(config.settings.report))
      throw new BadRequestException('Use the report URL name');
  }
  override get sourceIdentity() {
    return JSON.stringify([super.sourceIdentity, this.settings.report, this.settings.idAttribute]);
  }
  protected async *read(sample: boolean, get: Parameters<HttpSourceConnector['read']>[1]) {
    const { body } = await get(`${encodeURIComponent(this.settings.report)}?format=json`);
    const entries = rows((body as any)?.Report_Entry);
    yield* inventoryBatches({
      accounts: (sample ? entries.slice(0, 100) : entries).map((row) =>
        account(
          row,
          row[this.settings.idAttribute],
          row[this.settings.usernameAttribute],
          row[this.settings.statusAttribute] === undefined
            ? 'unknown'
            : String(row[this.settings.statusAttribute]) === this.settings.activeValue
              ? 'active'
              : 'disabled',
        ),
      ),
      authorizations: [],
      memberships: [],
    });
  }
}
