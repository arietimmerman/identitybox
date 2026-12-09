import { BadGatewayException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { groupBatch, memberBatch, userBatch } from '../administrative-utils';
import { ApiConnector, encodedId, responseObject, type ApiSession } from '../api-connector';
import { pageLimit, providerEndpoint, requiredText } from '../directory-api';
import { rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class PagerdutyConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^api\.(eu\.)?pagerduty\.com$/, /^\/?$/);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    PagerdutyConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    return { Authorization: `Token token=${requiredText(this.context.secret)}` };
  }
  private async *list(s: ApiSession, path: string, key: string, sample = false) {
    for (let offset = 0, page = 0; ; page++) {
      pageLimit(page);
      const d = responseObject(
        (
          await s.request({
            path: `${path}?limit=100&offset=${offset}`,
            method: 'GET',
            headers: { Accept: 'application/vnd.pagerduty+json;version=2' },
          })
        ).body,
      );
      const records = rows(d[key]);
      yield* records;
      if (sample) return;
      if (typeof d.more !== 'boolean')
        throw new BadGatewayException('PagerDuty omitted pagination state');
      if (!d.more) return;
      if (!records.length) throw new BadGatewayException('Incomplete PagerDuty page');
      offset += records.length;
    }
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    for await (const u of this.list(s, 'users', 'users', sample)) yield userBatch(u, u.id, u.email);
    if (sample) return;
    for await (const g of this.list(s, 'teams', 'teams')) {
      yield groupBatch(g, g.id, g.name);
      for await (const m of this.list(s, `teams/${encodedId(g.id)}/members`, 'members'))
        yield memberBatch(responseObject(m.user).id, g.id);
    }
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    for await (const m of this.list(
      await this.session(),
      `teams/${encodedId(group)}/members`,
      'members',
    ))
      if (responseObject(m.user).id === user) return true;
    return false;
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    await this.send(
      s,
      {
        path: `teams/${encodedId(c.entitlementId)}/users/${encodedId(c.externalId)}`,
        method: c.action === 'assign' ? 'PUT' : 'DELETE',
      },
      c,
      c.action === 'unassign',
    );
    return null;
  }
}
