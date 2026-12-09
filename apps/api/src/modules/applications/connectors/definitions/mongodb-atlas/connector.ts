import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { groupBatch, integer, memberBatch, strings, userBatch } from '../administrative-utils';
import {
  ApiConnector,
  acquireToken,
  credentialObject,
  encodedId,
  responseObject,
  type ApiSession,
} from '../api-connector';
import { pageLimit, providerEndpoint, requiredText } from '../directory-api';
import { rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class MongodbAtlasConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^cloud\.mongodb\.com$/, /^\/api\/atlas\/v2\/?$/);
    if (!/^[a-f0-9]{24}$/.test(c.settings.organizationId))
      throw new BadRequestException('Enter the Atlas organization ID');
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    MongodbAtlasConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    const k = credentialObject(this.context.secret);
    const token = await acquireToken(
      'https://cloud.mongodb.com/api/oauth/token',
      new URLSearchParams({ grant_type: 'client_credentials' }),
      this.context.transport,
      {
        Authorization: `Basic ${Buffer.from(requiredText(k.clientId) + ':' + requiredText(k.clientSecret)).toString('base64')}`,
      },
    );
    return { Authorization: `Bearer ${token}` };
  }
  private async *list(s: ApiSession, path: string, sample = false) {
    let count = 0;
    for (let page = 1; ; page++) {
      pageLimit(page);
      const d = responseObject(
        (
          await s.request({
            path: `${path}?itemsPerPage=100&pageNum=${page}`,
            method: 'GET',
            headers: { Accept: 'application/vnd.atlas.2025-03-12+json' },
          })
        ).body,
      );
      const list = rows(d.results);
      count += list.length;
      yield* list;
      if (sample) return;
      const total = integer(d.totalCount);
      if (count === total) return;
      if (!list.length || count > total)
        throw new BadGatewayException('Incomplete Atlas pagination');
    }
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    const org = encodedId(this.settings.organizationId);
    const roles = new Set<string>();
    for await (const u of this.list(s, `orgs/${org}/users`, sample)) {
      yield userBatch(
        u,
        u.id,
        u.username,
        u.orgMembershipStatus === 'ACTIVE' ? 'active' : 'unknown',
      );
      if (!sample) {
        for (const id of strings(u.teamIds)) yield memberBatch(u.id, id);
        for (const role of strings(responseObject(u.roles).orgRoles)) {
          const id = 'role:' + role;
          if (!roles.has(id)) {
            roles.add(id);
            yield groupBatch({ role }, id, role);
          }
          yield memberBatch(u.id, id);
        }
      }
    }
    if (!sample)
      for await (const g of this.list(s, `orgs/${org}/teams`)) yield groupBatch(g, g.id, g.name);
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    for await (const b of this.read(false, await this.session()))
      if (b.memberships.some((m) => m.account === user && m.authorization === group)) return true;
    return false;
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    if (c.entitlementId?.startsWith('role:'))
      throw new BadRequestException('Atlas organization roles are read-only');
    const path = `orgs/${encodedId(this.settings.organizationId)}/teams/${encodedId(c.entitlementId)}/users`;
    await this.send(
      s,
      {
        path: c.action === 'assign' ? path : `${path}/${encodedId(c.externalId)}`,
        method: c.action === 'assign' ? 'POST' : 'DELETE',
        headers: { Accept: 'application/vnd.atlas.2025-03-12+json' },
        ...(c.action === 'assign' ? { body: [{ id: c.externalId }] } : {}),
      },
      c,
      c.action === 'unassign',
    );
    return null;
  }
}
