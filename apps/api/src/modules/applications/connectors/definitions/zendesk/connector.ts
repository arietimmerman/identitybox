import { BadGatewayException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import { encodedId, responseObject, selectAttributes, type ApiSession } from '../api-connector';
import {
  DirectoryApiConnector,
  providerEndpoint,
  resourceId,
  userAccount,
  requiredText,
} from '../directory-api';
import { rows, nextPage } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class ZendeskConnector extends DirectoryApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^[a-z0-9-]+\.zendesk\.com$/);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    ZendeskConnector.validateSettings(c);
    super(manifest, c, ctx, `${c.settings.baseUrl.replace(/\/$/, '')}/api/v2`);
  }
  private async *list(s: ApiSession, resource: string, key: string, sample = false) {
    let path: string | undefined = `${resource}?page[size]=100`;
    const seen = new Set<string>();
    while (path) {
      const d = responseObject((await s.request({ path, method: 'GET' })).body);
      const records = rows(d[key]);
      yield* records;
      if (sample) return;
      if (typeof d.meta?.has_more !== 'boolean')
        throw new BadGatewayException('Zendesk omitted cursor pagination metadata');
      if (!d.meta.has_more) return;
      if (!records.length || !d.links?.next)
        throw new BadGatewayException('Incomplete Zendesk pagination');
      path = nextPage(d.links.next, seen);
    }
  }
  private async *searchUsers(s: ApiSession, username: string) {
    const seen = new Set<string>();
    let path: string | undefined =
      `users/search.json?query=${encodeURIComponent('email:' + JSON.stringify(requiredText(username)))}&per_page=100`;
    let count = 0;
    while (path) {
      const data = responseObject((await s.request({ path, method: 'GET' })).body);
      const records = rows(data.users);
      count += records.length;
      if (!Number.isSafeInteger(data.count) || data.count > 10000 || data.count < count)
        throw new BadGatewayException('Incomplete Zendesk account search');
      yield* records;
      path = nextPage(data.next_page, seen);
      if (!path && count !== data.count)
        throw new BadGatewayException('Incomplete Zendesk account search');
    }
  }
  protected users(s: ApiSession, sample = false, username?: string) {
    return username ? this.searchUsers(s, username) : this.list(s, 'users.json', 'users', sample);
  }
  protected groups(s: ApiSession) {
    return this.list(s, 'groups.json', 'groups');
  }
  protected user(r: Record<string, any>) {
    return userAccount(
      r,
      r.id,
      r.email || String(r.id),
      r.suspended === true || r.active === false
        ? 'disabled'
        : r.suspended === false && r.active === true
          ? 'active'
          : 'unknown',
    );
  }
  protected async *members(s: ApiSession, group: string) {
    for await (const r of this.list(
      s,
      `groups/${encodedId(group)}/memberships.json`,
      'group_memberships',
    ))
      yield { id: resourceId(r.user_id), membershipId: resourceId(r.id) };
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
              path: 'group_memberships.json',
              method: 'POST',
              body: { group_membership: { user_id: c.externalId, group_id: c.entitlementId } },
            }
          : { path: `group_memberships/${encodedId(membership)}.json`, method: 'DELETE' },
        c,
      );
      return null;
    }
    const user = selectAttributes(c.attributes, [
      'email',
      'name',
      'role',
      'custom_role_id',
      'external_id',
      'phone',
      'time_zone',
      'locale',
      'suspended',
      'user_fields',
    ]);
    if (c.action === 'create') {
      requiredText(user.email);
      requiredText(user.name);
    }
    if (c.action === 'enable' || c.action === 'disable') user.suspended = c.action === 'disable';
    const r = await this.send(
      s,
      {
        path: c.action === 'create' ? 'users.json' : `users/${encodedId(c.externalId)}.json`,
        method: c.action === 'create' ? 'POST' : 'PUT',
        body: { user },
      },
      c,
    );
    return c.action === 'create'
      ? { id: resourceId(responseObject(responseObject(r.body).user).id) }
      : null;
  }
}
