import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { groupBatch, memberBatch, strings, userBatch } from '../administrative-utils';
import {
  ApiConnector,
  acquireToken,
  credentialObject,
  encodedId,
  responseObject,
  type ApiSession,
} from '../api-connector';
import { providerEndpoint, requiredText, resourceId } from '../directory-api';
import { nextPage, rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class BitwardenConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^api\.bitwarden\.(com|eu)$/, /^\/public\/?$/);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    BitwardenConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    const k = credentialObject(this.context.secret);
    const host = new URL(this.settings.baseUrl).hostname;
    const token = await acquireToken(
      `https://${host.replace('api.', 'identity.')}/connect/token`,
      new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'api.organization',
        client_id: requiredText(k.clientId),
        client_secret: requiredText(k.clientSecret),
      }),
      this.context.transport,
    );
    return { Authorization: `Bearer ${token}` };
  }
  private async *list(s: ApiSession, path: string, sample = false) {
    let token: string | undefined;
    const seen = new Set<string>();
    do {
      const d = responseObject(
        (
          await s.request({
            path: path + (token ? '?continuationToken=' + encodeURIComponent(token) : ''),
            method: 'GET',
          })
        ).body,
      );
      yield* rows(d.data);
      if (sample) return;
      token = nextPage(d.continuationToken, seen);
    } while (token);
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    for await (const u of this.list(s, 'members', sample))
      yield userBatch(
        u,
        u.id,
        u.email,
        u.status === 2 ? 'active' : u.status === -1 ? 'disabled' : 'unknown',
      );
    if (sample) return;
    for await (const g of this.list(s, 'groups')) {
      yield groupBatch(g, g.id, g.name);
      for (const id of await this.members(s, resourceId(g.id))) yield memberBatch(id, g.id);
    }
  }
  private async members(s: ApiSession, id: string) {
    return strings(
      (await s.request({ path: `groups/${encodedId(id)}/member-ids`, method: 'GET' })).body,
    );
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    return (await this.members(await this.session(), group)).includes(user);
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    const members = await this.members(s, requiredText(c.entitlementId));
    const ids =
      c.action === 'assign'
        ? [...new Set([...members, requiredText(c.externalId)])]
        : members.filter((v) => v !== c.externalId);
    await this.send(
      s,
      { path: `groups/${encodedId(c.entitlementId)}/member-ids`, method: 'PUT', body: ids },
      c,
    );
    return null;
  }
}
