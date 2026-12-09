import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ConnectorDefinition } from '../../basic.connector';
import { HttpSourceConnector, account, nextPage, rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';

export class BambooHrConnector extends HttpSourceConnector {
  override readonly definition: ConnectorDefinition = {
    id: 'bamboohr',
    version: 1,
    parent: { id: 'webservices', version: 1 },
    label: manifest.label,
  };
  constructor(config: SettingsConfig, context: ConnectorContext) {
    if (!/^[a-zA-Z0-9-]+$/.test(config.settings.company))
      throw new BadRequestException('Invalid BambooHR company subdomain');
    // BambooHR uses the secret API key as the Basic username; it never enters persisted configuration.
    super(config, context, {
      baseUrl: `https://${config.settings.company}.bamboohr.com/api/v1`,
      auth: 'basic',
      username: 'api-key',
    });
  }
  protected override httpCredentials() {
    if (!this.context.secret) throw new BadRequestException('Configure the BambooHR API key');
    return { config: { ...this.config, username: this.context.secret }, secret: 'x' };
  }
  protected async *read(sample: boolean, get: Parameters<HttpSourceConnector['read']>[1]) {
    const seen = new Set<string>();
    let count = 0;
    let total: number | undefined;
    let path: string | undefined = 'employees?page[limit]=100&fields=workEmail,status';
    while (path) {
      const { body } = await get(path);
      const data = body as any;
      const accounts = rows(data?.data).map((row) =>
        account(
          row,
          row.employeeId,
          row.workEmail || String(row.employeeId),
          String(row.status).toLowerCase() === 'active'
            ? 'active'
            : String(row.status).toLowerCase() === 'inactive'
              ? 'disabled'
              : 'unknown',
        ),
      );
      count += accounts.length;
      yield { accounts, authorizations: [], memberships: [] };
      if (sample) break;
      if (data.meta?.total !== undefined) {
        const current = data.meta.total;
        if (!Number.isInteger(current) || current < 0 || (total !== undefined && total !== current))
          throw new BadGatewayException('BambooHR roster changed during pagination');
        total = current;
      }
      path = nextPage(
        typeof data._links?.next === 'object' ? data._links.next.href : data._links?.next,
        seen,
      );
    }
    if (!sample && total !== undefined && total !== count)
      throw new BadGatewayException('Incomplete BambooHR roster pagination');
  }
}
