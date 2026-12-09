import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { groupBatch, integer, memberBatch, userBatch } from '../administrative-utils';
import {
  ApiConnector,
  encodedId,
  responseObject,
  selectAttributes,
  type ApiSession,
} from '../api-connector';
import { pageLimit, providerEndpoint, requiredText, resourceId } from '../directory-api';
import { rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class JumpcloudConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^console\.jumpcloud\.com$/, /^\/api\/?$/);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    JumpcloudConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    return { 'x-api-key': requiredText(this.context.secret) };
  }
  private async *list(s: ApiSession, path: string, key?: string, sample = false) {
    for (let skip = 0, page = 0; ; page++) {
      pageLimit(page);
      const r = await s.request({ path: `${path}?limit=100&skip=${skip}`, method: 'GET' });
      const list = rows(key ? responseObject(r.body)[key] : r.body);
      yield* list;
      if (sample) return;
      const total =
        r.headers['total-count'] ??
        r.headers['x-total-count'] ??
        (key ? String(responseObject(r.body).totalCount ?? '') || undefined : undefined);
      if (total !== undefined) {
        if (!/^\d+$/.test(total)) throw new BadGatewayException('Invalid JumpCloud total');
        if (skip + list.length >= integer(Number(total))) return;
        if (!list.length) throw new BadGatewayException('Incomplete JumpCloud list');
      } else if (list.length < 100) return;
      skip += list.length;
    }
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    for await (const u of this.list(s, 'systemusers', 'results', sample))
      yield userBatch(
        u,
        u._id,
        u.username,
        u.suspended === true ? 'disabled' : u.suspended === false ? 'active' : 'unknown',
      );
    if (sample) return;
    for await (const g of this.list(s, 'v2/usergroups')) {
      yield groupBatch(g, g.id, g.name);
      for await (const m of this.list(s, `v2/usergroups/${encodedId(g.id)}/members`))
        yield memberBatch(m.id, g.id);
    }
  }
  override get canFindAccount() {
    return true;
  }
  override get creationLookupAttribute() {
    return 'username';
  }
  override async findAccount(username: string) {
    let id: string | null = null;
    for await (const u of this.list(await this.session(), 'systemusers', 'results'))
      if (u.username === username) {
        if (id) throw new BadGatewayException('Ambiguous JumpCloud username');
        id = resourceId(u._id);
      }
    return id;
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    for await (const m of this.list(
      await this.session(),
      `v2/usergroups/${encodedId(group)}/members`,
    ))
      if (m.id === user) return true;
    return false;
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    if (c.action === 'assign' || c.action === 'unassign') {
      const g = responseObject(
        (await s.request({ path: `v2/usergroups/${encodedId(c.entitlementId)}`, method: 'GET' }))
          .body,
      );
      if (g.memberQuery) throw new BadRequestException('Dynamic JumpCloud groups are read-only');
      await this.send(
        s,
        {
          path: `v2/usergroups/${encodedId(c.entitlementId)}/members`,
          method: 'POST',
          body: { op: c.action === 'assign' ? 'add' : 'remove', type: 'user', id: c.externalId },
        },
        c,
      );
      return null;
    }
    const body = selectAttributes(c.attributes, [
      'username',
      'email',
      'firstname',
      'lastname',
      'displayname',
      'description',
    ]);
    if (c.action === 'create') {
      requiredText(body.username);
      requiredText(body.email);
    }
    if (c.action === 'enable' || c.action === 'disable') body.suspended = c.action === 'disable';
    const r = await this.send(
      s,
      {
        path: c.action === 'create' ? 'systemusers' : `systemusers/${encodedId(c.externalId)}`,
        method: c.action === 'create' ? 'POST' : 'PUT',
        body,
      },
      c,
    );
    return c.action === 'create' ? { id: resourceId(responseObject(r.body)._id) } : null;
  }
}
