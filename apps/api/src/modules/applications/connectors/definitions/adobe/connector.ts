import { BadGatewayException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { groupBatch, memberBatch, userBatch } from '../administrative-utils';
import { ApiConnector, encodedId, responseObject, type ApiSession } from '../api-connector';
import { pageLimit, providerEndpoint, requiredText } from '../directory-api';
import { rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class AdobeConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(
      c.settings.baseUrl,
      /^usermanagement\.adobe\.io$/,
      /^\/v2\/usermanagement\/?$/,
    );
    requiredText(c.settings.organizationId);
    requiredText(c.settings.clientId);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    AdobeConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    return {
      Authorization: `Bearer ${requiredText(this.context.secret)}`,
      'x-api-key': this.settings.clientId,
    };
  }
  private async *list(s: ApiSession, kind: 'users' | 'groups', group?: string, sample = false) {
    for (let page = 0; ; page++) {
      pageLimit(page);
      const d = responseObject(
        (
          await s.request({
            path: `${kind}/${encodedId(this.settings.organizationId)}/${page}${group ? '/' + encodeURIComponent(group) : ''}`,
            method: 'GET',
          })
        ).body,
      );
      const list = rows(d[kind]);
      yield* list;
      if (sample) return;
      if (typeof d.lastPage !== 'boolean') throw new BadGatewayException('Adobe omitted lastPage');
      if (d.lastPage) return;
      if (!list.length) throw new BadGatewayException('Incomplete Adobe page');
    }
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    for await (const u of this.list(s, 'users', undefined, sample))
      yield userBatch(u, u.email, u.email, u.status === 'active' ? 'active' : 'unknown');
    if (sample) return;
    for await (const g of this.list(s, 'groups')) {
      yield groupBatch(g, g.groupName, g.groupName);
      for await (const u of this.list(s, 'users', requiredText(g.groupName)))
        yield memberBatch(u.email, g.groupName);
    }
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    for await (const u of this.list(await this.session(), 'users', group))
      if (u.email === user) return true;
    return false;
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    const action =
      c.action === 'assign'
        ? { add: { group: [requiredText(c.entitlementId)] } }
        : { remove: { group: [requiredText(c.entitlementId)] } };
    const r = await this.send(
      s,
      {
        path: `action/${encodedId(this.settings.organizationId)}`,
        method: 'POST',
        body: [{ user: requiredText(c.externalId), do: [action] }],
      },
      c,
    );
    const d = responseObject(r.body);
    if (d.result !== 'success' || (d.errors && rows(d.errors).length) || Number(d.notCompleted) > 0)
      throw new BadGatewayException('Adobe did not complete the membership action');
    return null;
  }
}
