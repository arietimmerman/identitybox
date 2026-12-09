import { BadGatewayException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import { encodedId, responseObject, selectAttributes, type ApiSession } from '../api-connector';
import {
  DirectoryApiConnector,
  resourceId,
  userAccount,
  requiredText,
  pageLimit,
} from '../directory-api';
import { rows, nextPage } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class BoxConnector extends DirectoryApiConnector {
  static validateSettings(_c: SettingsConfig) {}
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    super(manifest, c, ctx, 'https://api.box.com/2.0');
  }
  override get creationLookupAttribute() {
    return 'login';
  }
  private async *list(s: ApiSession, path: string, sample = false) {
    let offset = 0;
    for (let page = 0; ; page++) {
      pageLimit(page);
      const d = responseObject(
        (
          await s.request({
            path: `${path}${path.includes('?') ? '&' : '?'}limit=100&offset=${offset}`,
            method: 'GET',
          })
        ).body,
      );
      const records = rows(d.entries);
      if (
        !Number.isSafeInteger(d.total_count) ||
        d.total_count < 0 ||
        !Number.isSafeInteger(d.limit) ||
        d.limit <= 0 ||
        d.offset !== offset
      )
        throw new BadGatewayException('Invalid Box page');
      yield* records;
      if (sample) return;
      offset += d.limit;
      if (offset >= d.total_count) return;
      if (!records.length) throw new BadGatewayException('Incomplete Box collection');
    }
  }
  private async *userPages(s: ApiSession, sample: boolean, username?: string) {
    const seen = new Set<string>();
    let marker: string | undefined;
    do {
      const query = new URLSearchParams({
        user_type: 'managed',
        fields: 'id,login,name,status,role',
        limit: '100',
        usemarker: 'true',
        ...(marker ? { marker } : {}),
        ...(username ? { filter_term: username } : {}),
      });
      const data = responseObject(
        (await s.request({ path: `users?${query}`, method: 'GET' })).body,
      );
      yield* rows(data.entries);
      if (sample) return;
      marker = nextPage(data.next_marker, seen);
    } while (marker);
  }
  protected users(s: ApiSession, sample = false, username?: string) {
    return this.userPages(s, sample, username);
  }
  protected groups(s: ApiSession) {
    return this.list(s, 'groups');
  }
  protected user(r: Record<string, any>) {
    return userAccount(
      r,
      r.id,
      r.login,
      r.status === 'active' ? 'active' : r.status === 'inactive' ? 'disabled' : 'unknown',
    );
  }
  protected async *members(s: ApiSession, group: string) {
    for await (const r of this.list(s, `groups/${encodedId(group)}/memberships`))
      yield { id: resourceId(responseObject(r.user).id), membershipId: resourceId(r.id) };
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    if (c.action === 'assign' || c.action === 'unassign') {
      let membership: string | undefined;
      for await (const m of this.members(s, c.entitlementId!))
        if (m.id === c.externalId) membership = m.membershipId;
      if ((c.action === 'assign') === !!membership) return null;
      await this.send(
        s,
        c.action === 'assign'
          ? {
              path: 'group_memberships',
              method: 'POST',
              body: { user: { id: c.externalId }, group: { id: c.entitlementId }, role: 'member' },
            }
          : { path: `group_memberships/${encodedId(membership)}`, method: 'DELETE' },
        c,
      );
      return null;
    }
    const body = selectAttributes(c.attributes, [
      'login',
      'name',
      'role',
      'language',
      'is_sync_enabled',
      'job_title',
      'phone',
      'address',
      'space_amount',
      'status',
    ]);
    if (c.action === 'create') {
      requiredText(body.login);
      requiredText(body.name);
    }
    if (c.action === 'enable' || c.action === 'disable')
      body.status = c.action === 'enable' ? 'active' : 'inactive';
    const r = await this.send(
      s,
      {
        path: c.action === 'create' ? 'users' : `users/${encodedId(c.externalId)}`,
        method: c.action === 'create' ? 'POST' : 'PUT',
        body,
      },
      c,
    );
    return c.action === 'create' ? { id: resourceId(responseObject(r.body).id) } : null;
  }
}
