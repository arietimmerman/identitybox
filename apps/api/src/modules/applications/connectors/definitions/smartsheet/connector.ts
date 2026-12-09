import { BadGatewayException } from '@nestjs/common';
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
export class SmartsheetConnector extends DirectoryApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^api\.smartsheet\.(com|eu|au)$/, /^\/2\.0\/?$/);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    SmartsheetConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }
  protected override validateResponse(response: import('../../remote-http').HttpResult) {
    super.validateResponse(response);
    const body = responseObject(response.body);
    if (body.resultCode !== undefined && body.resultCode !== 0)
      throw new BadGatewayException('Smartsheet operation did not succeed');
  }
  private async *list(s: ApiSession, resource: string, sample = false) {
    let count = 0;
    for (let page = 1; ; page++) {
      pageLimit(page);
      const d = responseObject(
        (
          await s.request({
            path: `${resource}${resource.includes('?') ? '&' : '?'}pageSize=100&page=${page}`,
            method: 'GET',
          })
        ).body,
      );
      const records = rows(d.data);
      count += records.length;
      if (
        d.pageNumber !== page ||
        !Number.isSafeInteger(d.totalPages) ||
        !Number.isSafeInteger(d.totalCount) ||
        d.totalCount < count
      )
        throw new BadGatewayException('Invalid Smartsheet page');
      yield* records;
      if (sample) return;
      if (page >= d.totalPages) {
        if (count !== d.totalCount)
          throw new BadGatewayException('Incomplete Smartsheet collection');
        return;
      }
      if (!records.length) throw new BadGatewayException('Incomplete Smartsheet collection');
    }
  }
  protected users(s: ApiSession, sample = false, username?: string) {
    return this.list(s, `users${username ? `?email=${encodeURIComponent(username)}` : ''}`, sample);
  }
  protected groups(s: ApiSession) {
    return this.list(s, 'groups');
  }
  protected user(r: Record<string, any>) {
    return userAccount(
      r,
      r.id,
      r.email,
      r.status === 'ACTIVE'
        ? 'active'
        : ['DECLINED', 'DEACTIVATED'].includes(r.status)
          ? 'disabled'
          : 'unknown',
    );
  }
  protected async *members(s: ApiSession, group: string) {
    const d = responseObject(
      (await s.request({ path: `groups/${encodedId(group)}`, method: 'GET' })).body,
    );
    if (resourceId(d.id) !== group) throw new BadGatewayException('Smartsheet group ID mismatch');
    for (const m of rows(d.members)) yield { id: resourceId(m.id) };
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    if (c.action === 'assign' || c.action === 'unassign') {
      let exists = false;
      for await (const m of this.members(s, c.entitlementId!))
        if (m.id === c.externalId) exists = true;
      if ((c.action === 'assign') === exists) return null;
      let body: unknown;
      if (c.action === 'assign') {
        const u = responseObject(
          (await s.request({ path: `users/${encodedId(c.externalId)}`, method: 'GET' })).body,
        );
        if (resourceId(u.id) !== c.externalId)
          throw new BadGatewayException('Smartsheet user ID mismatch');
        body = [{ email: requiredText(u.email) }];
      }
      await this.send(
        s,
        {
          path: `groups/${encodedId(c.entitlementId)}/members${c.action === 'unassign' ? `/${encodedId(c.externalId)}` : ''}`,
          method: c.action === 'assign' ? 'POST' : 'DELETE',
          body,
        },
        c,
      );
      return null;
    }
    const body = selectAttributes(c.attributes, [
      'email',
      'firstName',
      'lastName',
      'admin',
      'licensedSheetCreator',
      'groupAdmin',
      'resourceViewer',
    ]);
    if (c.action === 'create') {
      requiredText(body.email);
      if (body.admin === undefined) body.admin = false;
      if (body.licensedSheetCreator === undefined) body.licensedSheetCreator = false;
    }
    const r = await this.send(
      s,
      {
        path: c.action === 'create' ? 'users' : `users/${encodedId(c.externalId)}`,
        method: c.action === 'create' ? 'POST' : 'PUT',
        body,
      },
      c,
    );
    const result = responseObject(r.body);
    if (result.resultCode !== 0)
      throw new BadGatewayException('Smartsheet operation did not succeed');
    return c.action === 'create' ? { id: resourceId(responseObject(result.result).id) } : null;
  }
}
