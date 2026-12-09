import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import { encodedId, responseObject, selectAttributes, type ApiSession } from '../api-connector';
import {
  DirectoryApiConnector,
  providerEndpoint,
  resourceId,
  userAccount,
  booleanStatus,
  requiredText,
  pageLimit,
} from '../directory-api';
import { rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
function queryValue(value: string) {
  if (/[\^\r\n]|javascript:/i.test(requiredText(value)))
    throw new BadRequestException('Invalid ServiceNow query value');
  return value;
}
export class ServiceNowConnector extends DirectoryApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^[a-z0-9-]+\.service-now\.com$/);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    ServiceNowConnector.validateSettings(c);
    super(manifest, c, ctx, `${c.settings.baseUrl.replace(/\/$/, '')}/api/now/table`);
  }
  override get creationLookupAttribute() {
    return 'user_name';
  }
  private async *table(s: ApiSession, table: string, fields: string, filter = '', sample = false) {
    for (let page = 0; ; page++) {
      pageLimit(page);
      const query = new URLSearchParams({
        sysparm_limit: '100',
        sysparm_offset: String(page * 100),
        sysparm_fields: fields,
        sysparm_exclude_reference_link: 'true',
        sysparm_display_value: 'false',
        sysparm_query: `${filter ? filter + '^' : ''}ORDERBYsys_id`,
      });
      const r = await s.request({ path: `${table}?${query}`, method: 'GET' });
      const records = rows(responseObject(r.body).result);
      yield* records;
      if (sample) return;
      // ACL evaluation can produce short pages. The table API total is required to avoid truncation.
      const raw = r.headers['x-total-count'];
      const total = Number(raw);
      if (raw === undefined || !/^\d+$/.test(raw) || !Number.isSafeInteger(total))
        throw new BadGatewayException(
          'ServiceNow omitted a valid total count; check Table API permissions',
        );
      if ((page + 1) * 100 >= total) return;
    }
  }
  protected users(s: ApiSession, sample = false, username?: string) {
    return this.table(
      s,
      'sys_user',
      'sys_id,user_name,email,first_name,last_name,active,title,department',
      username ? `user_name=${queryValue(username)}` : '',
      sample,
    );
  }
  protected groups(s: ApiSession) {
    return this.table(s, 'sys_user_group', 'sys_id,name,description');
  }
  protected user(r: Record<string, any>) {
    return userAccount(r, r.sys_id, r.user_name, booleanStatus(r.active));
  }
  protected override group(r: Record<string, any>) {
    return super.group({ ...r, id: r.sys_id });
  }
  protected async *members(s: ApiSession, group: string) {
    for await (const r of this.table(
      s,
      'sys_user_grmember',
      'sys_id,user,group',
      `group=${queryValue(group)}`,
    ))
      yield { id: resourceId(r.user), membershipId: resourceId(r.sys_id) };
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
              path: 'sys_user_grmember',
              method: 'POST',
              body: { user: c.externalId, group: c.entitlementId },
            }
          : { path: `sys_user_grmember/${encodedId(membership)}`, method: 'DELETE' },
        c,
      );
      return null;
    }
    const body = selectAttributes(c.attributes, [
      'user_name',
      'email',
      'first_name',
      'last_name',
      'active',
      'title',
      'department',
      'company',
      'location',
      'phone',
      'mobile_phone',
    ]);
    if (c.action === 'create') requiredText(body.user_name);
    if (c.action === 'enable' || c.action === 'disable') body.active = c.action === 'enable';
    const r = await this.send(
      s,
      {
        path: c.action === 'create' ? 'sys_user' : `sys_user/${encodedId(c.externalId)}`,
        method: c.action === 'create' ? 'POST' : 'PATCH',
        body,
      },
      c,
    );
    return c.action === 'create'
      ? { id: resourceId(responseObject(responseObject(r.body).result).sys_id) }
      : null;
  }
}
