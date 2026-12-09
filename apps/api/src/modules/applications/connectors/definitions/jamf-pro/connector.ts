import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import {
  administrativeEndpoint,
  groupBatch,
  memberBatch,
  userBatch,
} from '../administrative-utils';
import {
  ApiConnector,
  acquireToken,
  credentialObject,
  encodedId,
  responseObject,
  type ApiSession,
} from '../api-connector';
import { booleanStatus, requiredText, resourceId } from '../directory-api';
import { rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class JamfProConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    administrativeEndpoint(c.settings.baseUrl);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    JamfProConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    const k = credentialObject(this.context.secret);
    const token = await acquireToken(
      new URL(this.settings.baseUrl).origin + '/api/oauth/token',
      new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: requiredText(k.clientId),
        client_secret: requiredText(k.clientSecret),
      }),
      this.context.transport,
    );
    return { Authorization: `Bearer ${token}` };
  }
  private async user(s: ApiSession, id: string) {
    return responseObject(
      responseObject(
        (await s.request({ path: `JSSResource/accounts/userid/${encodedId(id)}`, method: 'GET' }))
          .body,
      ).account,
    );
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    const d = responseObject(
      responseObject((await s.request({ path: 'JSSResource/accounts', method: 'GET' })).body)
        .accounts,
    );
    const users = rows(d.users);
    for (const row of sample ? users.slice(0, 100) : users) {
      const u = await this.user(s, resourceId(row.id));
      const safe = { ...u };
      delete safe.password;
      delete safe.password_sha256;
      yield userBatch(
        safe,
        u.id,
        u.name,
        u.enabled === 'Enabled'
          ? 'active'
          : u.enabled === 'Disabled'
            ? 'disabled'
            : booleanStatus(u.enabled),
      );
      if (!sample) for (const g of rows(u.groups)) yield memberBatch(u.id, g.id);
    }
    if (!sample) for (const g of rows(d.groups)) yield groupBatch(g, g.id, g.name);
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    return rows((await this.user(await this.session(), user)).groups).some(
      (g) => String(g.id) === group,
    );
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    const u = await this.user(s, requiredText(c.externalId));
    const groups = rows(u.groups).map((g) => resourceId(g.id));
    const next =
      c.action === 'assign'
        ? [...new Set([...groups, requiredText(c.entitlementId)])]
        : groups.filter((g) => g !== c.entitlementId);
    const escape = (v: string) =>
      v.replace(
        /[<>&'\"]/g,
        (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[ch]!,
      );
    const body = `<account><groups>${next.map((id) => '<group><id>' + escape(id) + '</id></group>').join('')}</groups></account>`;
    await this.send(
      s,
      {
        path: `JSSResource/accounts/userid/${encodedId(c.externalId)}`,
        method: 'PUT',
        headers: { 'Content-Type': 'application/xml' },
        body,
      },
      c,
    );
    return null;
  }
}
