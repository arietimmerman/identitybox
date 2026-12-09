import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import {
  administrativeEndpoint,
  groupBatch,
  integer,
  memberBatch,
  strings,
  userBatch,
} from '../administrative-utils';
import { ApiConnector, encodedId, responseObject, type ApiSession } from '../api-connector';
import { pageLimit, requiredText } from '../directory-api';
import { rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class SplunkConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    administrativeEndpoint(c.settings.baseUrl);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    SplunkConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    return { Authorization: `Splunk ${requiredText(this.context.secret)}` };
  }
  private async *list(s: ApiSession, path: string, sample = false) {
    let count = 0;
    for (let page = 0; ; page++) {
      pageLimit(page);
      const d = responseObject(
        (
          await s.request({
            path: `services/${path}?output_mode=json&count=100&offset=${count}`,
            method: 'GET',
          })
        ).body,
      );
      const list = rows(d.entry);
      count += list.length;
      yield* list;
      if (sample) return;
      const total = integer(responseObject(d.paging).total);
      if (count === total) return;
      if (!list.length || count > total) throw new BadGatewayException('Incomplete Splunk list');
    }
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    for await (const u of this.list(s, 'authentication/users', sample)) {
      const content = responseObject(u.content);
      if (content.type !== 'Splunk') continue;
      const safe = { ...content };
      delete safe.password;
      yield userBatch(safe, u.name, u.name);
      if (!sample) for (const role of strings(content.roles)) yield memberBatch(u.name, role);
    }
    if (!sample)
      for await (const g of this.list(s, 'authorization/roles'))
        yield groupBatch(responseObject(g.content), g.name, g.name);
  }
  override get canReadMembership() {
    return true;
  }
  private async user(s: ApiSession, id: string) {
    const d = responseObject(
      (
        await s.request({
          path: `services/authentication/users/${encodedId(id)}?output_mode=json`,
          method: 'GET',
        })
      ).body,
    );
    const list = rows(d.entry);
    if (list.length !== 1) throw new BadGatewayException('Missing Splunk user');
    const u = responseObject(list[0].content);
    if (u.type !== 'Splunk') throw new BadRequestException('External Splunk users are read-only');
    return u;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    return strings((await this.user(await this.session(), user)).roles).includes(group);
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    const u = await this.user(s, requiredText(c.externalId));
    const roles = strings(u.roles);
    const next =
      c.action === 'assign'
        ? [...new Set([...roles, requiredText(c.entitlementId)])]
        : roles.filter((v) => v !== c.entitlementId);
    if (!next.length) throw new BadRequestException('Splunk requires at least one role');
    const form = new URLSearchParams();
    for (const role of next) form.append('roles', role);
    await this.send(
      s,
      {
        path: `services/authentication/users/${encodedId(c.externalId)}?output_mode=json`,
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      },
      c,
    );
    return null;
  }
}
