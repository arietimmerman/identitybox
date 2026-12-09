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
} from '../directory-api';
import { rows, nextPage } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
const fields = [
  'Username',
  'Email',
  'FirstName',
  'LastName',
  'Alias',
  'TimeZoneSidKey',
  'LocaleSidKey',
  'EmailEncodingKey',
  'LanguageLocaleKey',
  'ProfileId',
  'IsActive',
  'Title',
  'Department',
  'CompanyName',
];
function literal(value: string) {
  return requiredText(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
export class SalesforceConnector extends DirectoryApiConnector {
  static validateSettings(config: SettingsConfig) {
    providerEndpoint(config.settings.baseUrl, /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.my\.salesforce\.com$/);
    if (!/^v[0-9]{2,3}\.0$/.test(config.settings.apiVersion))
      throw new BadRequestException('Invalid Salesforce API version');
  }
  constructor(config: SettingsConfig, context: ConnectorContext) {
    SalesforceConnector.validateSettings(config);
    super(
      manifest,
      config,
      context,
      `${config.settings.baseUrl.replace(/\/$/, '')}/services/data/${config.settings.apiVersion}`,
    );
  }
  override get creationLookupAttribute() {
    return 'Username';
  }
  private async *query(session: ApiSession, query: string, sample = false) {
    let path: string | undefined = `query?q=${encodeURIComponent(query)}`;
    const seen = new Set<string>();
    let count = 0;
    while (path) {
      const data = responseObject((await session.request({ path, method: 'GET' })).body);
      const records = rows(data.records);
      count += records.length;
      if (
        !Number.isSafeInteger(data.totalSize) ||
        data.totalSize < count ||
        typeof data.done !== 'boolean'
      )
        throw new BadGatewayException('Invalid Salesforce query page');
      yield* records;
      if (sample) return;
      if (data.done) {
        if (count !== data.totalSize) throw new BadGatewayException('Incomplete Salesforce query');
        return;
      }
      if (!records.length || !data.nextRecordsUrl)
        throw new BadGatewayException('Missing Salesforce query continuation');
      path = nextPage(data.nextRecordsUrl, seen);
      if (path?.startsWith('/')) path = new URL(path, this.config.baseUrl).href;
    }
  }
  protected users(s: ApiSession, sample = false, username?: string) {
    return this.query(
      s,
      `SELECT Id,Username,Email,FirstName,LastName,IsActive,ProfileId,UserType FROM User${username ? ` WHERE Username = '${literal(username)}'` : ''}`,
      sample,
    );
  }
  protected groups(s: ApiSession) {
    return this.query(s, "SELECT Id,Name,Type FROM Group WHERE Type = 'Regular'");
  }
  protected user(r: Record<string, any>) {
    return userAccount(r, r.Id, r.Username, booleanStatus(r.IsActive));
  }
  protected override group(r: Record<string, any>) {
    return super.group({ ...r, id: r.Id, name: r.Name });
  }
  protected async *members(s: ApiSession, group: string) {
    for await (const r of this.query(
      s,
      `SELECT Id,UserOrGroupId FROM GroupMember WHERE GroupId = '${literal(group)}'`,
    )) {
      // Salesforce user IDs start with 005; nested groups are not direct user memberships.
      if (resourceId(r.UserOrGroupId).startsWith('005'))
        yield { id: r.UserOrGroupId, membershipId: resourceId(r.Id) };
    }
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
              path: 'sobjects/GroupMember',
              method: 'POST',
              body: { GroupId: c.entitlementId, UserOrGroupId: c.externalId },
            }
          : { path: `sobjects/GroupMember/${encodedId(membership)}`, method: 'DELETE' },
        c,
      );
      return null;
    }
    const body = selectAttributes(c.attributes, fields);
    if (c.action === 'create')
      for (const key of [
        'Username',
        'LastName',
        'Alias',
        'Email',
        'TimeZoneSidKey',
        'LocaleSidKey',
        'EmailEncodingKey',
        'LanguageLocaleKey',
        'ProfileId',
      ])
        requiredText(body[key]);
    if (c.action === 'enable' || c.action === 'disable') body.IsActive = c.action === 'enable';
    const r = await this.send(
      s,
      {
        path: c.action === 'create' ? 'sobjects/User' : `sobjects/User/${encodedId(c.externalId)}`,
        method: c.action === 'create' ? 'POST' : 'PATCH',
        body,
      },
      c,
    );
    if (c.action !== 'create') return null;
    const result = responseObject(r.body);
    if (result.success !== true)
      throw new BadGatewayException('Salesforce creation did not succeed');
    return { id: resourceId(result.id) };
  }
}
