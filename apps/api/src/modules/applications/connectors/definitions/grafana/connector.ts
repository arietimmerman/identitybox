import { BadGatewayException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import {
  administrativeEndpoint,
  groupBatch,
  integer,
  memberBatch,
  userBatch,
} from '../administrative-utils';
import { ApiConnector, encodedId, responseObject, type ApiSession } from '../api-connector';
import { pageLimit, requiredText } from '../directory-api';
import { rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class GrafanaConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    administrativeEndpoint(c.settings.baseUrl);
    requiredText(c.settings.organizationId);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    GrafanaConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    return {
      Authorization: `Bearer ${requiredText(this.context.secret)}`,
      'X-Grafana-Org-Id': this.settings.organizationId,
    };
  }
  protected override async session() {
    const s = await super.session();
    const org = responseObject((await s.request({ path: 'api/org', method: 'GET' })).body);
    if (String(org.id) !== this.settings.organizationId)
      throw new BadGatewayException('Grafana credential organization mismatch');
    return s;
  }
  private async *teams(s: ApiSession) {
    for (let page = 1; ; page++) {
      pageLimit(page);
      const d = responseObject(
        (await s.request({ path: `api/teams/search?perpage=100&page=${page}`, method: 'GET' }))
          .body,
      );
      const list = rows(d.teams);
      yield* list;
      const total = integer(d.totalCount);
      if (page * 100 >= total) return;
      if (!list.length) throw new BadGatewayException('Incomplete Grafana teams');
    }
  }
  private async members(s: ApiSession, id: string) {
    return rows(
      (await s.request({ path: `api/teams/${encodedId(id)}/members`, method: 'GET' })).body,
    );
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    // Organization endpoint returns a complete array, unlike global administrator search.
    const users = rows((await s.request({ path: 'api/org/users', method: 'GET' })).body);
    for (const u of sample ? users.slice(0, 100) : users)
      yield userBatch(u, u.userId, u.email || u.login);
    if (sample) return;
    for await (const g of this.teams(s)) {
      yield groupBatch(g, g.id, g.name);
      for (const m of await this.members(s, String(g.id))) yield memberBatch(m.userId, g.id);
    }
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    return (await this.members(await this.session(), group)).some((m) => String(m.userId) === user);
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    await this.send(
      s,
      {
        path: `api/teams/${encodedId(c.entitlementId)}/members${c.action === 'unassign' ? '/' + encodedId(c.externalId) : ''}`,
        method: c.action === 'assign' ? 'POST' : 'DELETE',
        ...(c.action === 'assign' ? { body: { userId: integer(Number(c.externalId)) } } : {}),
      },
      c,
      c.action === 'unassign',
    );
    return null;
  }
}
