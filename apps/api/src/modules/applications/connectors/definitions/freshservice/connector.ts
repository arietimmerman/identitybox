import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import { encodedId, responseObject, selectAttributes, type ApiSession } from '../api-connector';
import {
  DirectoryApiConnector,
  providerEndpoint,
  resourceId,
  userAccount,
  requiredText,
  pageLimit,
} from '../directory-api';
import { rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class FreshserviceConnector extends DirectoryApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^[a-z0-9-]+\.freshservice\.com$/);
    if (!/^[1-9][0-9]*$/.test(c.settings.workspaceId))
      throw new BadRequestException('Configure a Freshservice workspace ID');
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    FreshserviceConnector.validateSettings(c);
    super(manifest, c, ctx, `${c.settings.baseUrl.replace(/\/$/, '')}/api/v2`);
  }
  protected override async authentication() {
    return { Authorization: `Basic ${Buffer.from(`${this.context.secret}:X`).toString('base64')}` };
  }
  private async *list(s: ApiSession, resource: string, sample = false, filter = '') {
    for (let page = 1; ; page++) {
      pageLimit(page);
      const d = responseObject(
        (await s.request({ path: `${resource}?per_page=100&page=${page}${filter}`, method: 'GET' }))
          .body,
      );
      const records = rows(d[resource]);
      yield* records;
      if (sample || records.length < 100) return;
    }
  }
  protected users(s: ApiSession, sample = false, username?: string) {
    return this.list(s, 'agents', sample, username ? `&email=${encodeURIComponent(username)}` : '');
  }
  protected groups(s: ApiSession) {
    return this.list(s, 'groups', false, `&workspace_id=${this.settings.workspaceId}`);
  }
  protected user(r: Record<string, any>) {
    return userAccount(
      r,
      r.id,
      r.email,
      r.active === true ? 'active' : r.active === false ? 'disabled' : 'unknown',
    );
  }
  protected async *members(s: ApiSession, group: string) {
    const d = responseObject(
      responseObject((await s.request({ path: `groups/${encodedId(group)}`, method: 'GET' })).body)
        .group,
    );
    if (resourceId(d.id) !== group || !Array.isArray(d.members))
      throw new BadGatewayException('Freshservice omitted group membership evidence');
    for (const id of d.members) yield { id: resourceId(id) };
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    const body = selectAttributes(c.attributes, [
      'email',
      'first_name',
      'last_name',
      'job_title',
      'department_ids',
      'location_id',
      'work_phone_number',
      'mobile_phone_number',
      'time_zone',
      'language',
      'occasional',
      'signature',
      'custom_fields',
    ]);
    if (c.action === 'create') {
      requiredText(body.email);
      requiredText(body.first_name);
    }
    const r = await this.send(
      s,
      {
        path: c.action === 'create' ? 'agents' : `agents/${encodedId(c.externalId)}`,
        method: c.action === 'create' ? 'POST' : 'PUT',
        body,
      },
      c,
    );
    return c.action === 'create'
      ? { id: resourceId(responseObject(responseObject(r.body).agent).id) }
      : null;
  }
}
