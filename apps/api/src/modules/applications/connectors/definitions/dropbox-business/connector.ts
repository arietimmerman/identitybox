import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import { responseObject, type ApiSession } from '../api-connector';
import { DirectoryApiConnector, resourceId, userAccount } from '../directory-api';
import { rows, nextPage } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class DropboxBusinessConnector extends DirectoryApiConnector {
  static validateSettings(_c: SettingsConfig) {}
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    super(manifest, c, ctx, 'https://api.dropboxapi.com/2/team');
  }
  private async *list(
    s: ApiSession,
    path: string,
    continuation: string,
    key: string,
    body: unknown,
    sample = false,
  ) {
    const seen = new Set<string>();
    while (true) {
      const d = responseObject((await s.request({ path, method: 'POST', body })).body);
      const records = rows(d[key]);
      yield* records;
      if (sample) return;
      if (typeof d.has_more !== 'boolean')
        throw new BadGatewayException('Dropbox omitted pagination evidence');
      if (!d.has_more) return;
      const cursor = nextPage(d.cursor, seen);
      if (!cursor || !records.length)
        throw new BadGatewayException('Incomplete Dropbox collection');
      path = continuation;
      body = { cursor };
    }
  }
  protected users(s: ApiSession, sample = false) {
    return this.list(
      s,
      'members/list_v2',
      'members/list/continue_v2',
      'members',
      { limit: 100, include_removed: true },
      sample,
    );
  }
  protected groups(s: ApiSession) {
    return this.list(s, 'groups/list', 'groups/list/continue', 'groups', { limit: 100 });
  }
  protected user(r: Record<string, any>) {
    const p = responseObject(r.profile);
    return userAccount(
      r,
      p.team_member_id,
      p.email,
      p.status?.['.tag'] === 'active'
        ? 'active'
        : ['suspended', 'removed'].includes(p.status?.['.tag'])
          ? 'disabled'
          : 'unknown',
    );
  }
  protected override group(r: Record<string, any>) {
    return super.group({ ...r, id: r.group_id, name: r.group_name });
  }
  protected async *members(s: ApiSession, group: string) {
    for await (const m of this.list(
      s,
      'groups/members/list',
      'groups/members/list/continue',
      'members',
      { group: { '.tag': 'group_id', group_id: group }, limit: 100 },
    ))
      yield { id: resourceId(responseObject(m.profile).team_member_id) };
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    if (Object.keys(c.attributes).length)
      throw new BadRequestException('Dropbox suspension operations do not accept profile changes');
    await this.send(
      s,
      {
        path: c.action === 'enable' ? 'members/unsuspend' : 'members/suspend',
        method: 'POST',
        body: {
          user: { '.tag': 'team_member_id', team_member_id: c.externalId },
          ...(c.action === 'disable' ? { wipe_data: false } : {}),
        },
      },
      c,
    );
    return null;
  }
}
