import { BadGatewayException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import {
  administrativeEndpoint,
  groupBatch,
  memberBatch,
  strings,
  userBatch,
} from '../administrative-utils';
import {
  ApiConnector,
  encodedId,
  responseObject,
  selectAttributes,
  type ApiSession,
} from '../api-connector';
import { booleanStatus, requiredText } from '../directory-api';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class ElasticsearchConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    administrativeEndpoint(c.settings.baseUrl);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    ElasticsearchConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    return { Authorization: `ApiKey ${requiredText(this.context.secret)}` };
  }
  private async users(s: ApiSession) {
    return responseObject((await s.request({ path: '_security/user', method: 'GET' })).body);
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    const users = await this.users(s);
    if (!sample) {
      const roles = responseObject(
        (await s.request({ path: '_security/role', method: 'GET' })).body,
      );
      for (const [id, g] of Object.entries(roles)) yield groupBatch(responseObject(g), id, id);
    }
    for (const [id, row] of Object.entries(users).slice(0, sample ? 100 : undefined)) {
      const u = responseObject(row);
      yield userBatch(u, id, u.username, booleanStatus(u.enabled));
      if (!sample) for (const role of strings(u.roles)) yield memberBatch(id, role);
    }
  }
  override get canFindAccount() {
    return true;
  }
  override get creationLookupAttribute() {
    return 'username';
  }
  override async findAccount(username: string) {
    return Object.hasOwn(await this.users(await this.session()), username) ? username : null;
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    const d = await this.users(await this.session());
    return Object.hasOwn(d, user) && strings(responseObject(d[user]).roles).includes(group);
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    const id = requiredText(c.externalId);
    if (c.action === 'enable' || c.action === 'disable') {
      await this.send(
        s,
        { path: `_security/user/${encodedId(id)}/_${c.action}`, method: 'PUT' },
        c,
      );
      return null;
    }
    const all = await this.users(s);
    const current = responseObject(all[id]);
    if (
      typeof current.enabled !== 'boolean' ||
      !current.metadata ||
      typeof current.metadata !== 'object' ||
      Array.isArray(current.metadata)
    )
      throw new BadGatewayException(
        'Elasticsearch omitted account state required for a preserving update',
      );
    const preserved = {
      email: current.email,
      full_name: current.full_name,
      metadata: current.metadata,
      enabled: current.enabled,
      roles: strings(current.roles),
    };
    if (c.action === 'assign' || c.action === 'unassign') {
      const roles = strings(current.roles);
      preserved.roles =
        c.action === 'assign'
          ? [...new Set([...roles, requiredText(c.entitlementId)])]
          : roles.filter((v) => v !== c.entitlementId);
      await this.send(
        s,
        { path: `_security/user/${encodedId(id)}`, method: 'PUT', body: preserved },
        c,
      );
      return null;
    }
    const changes = selectAttributes(c.attributes, ['email', 'full_name', 'metadata']);
    await this.send(
      s,
      {
        path: `_security/user/${encodedId(id)}`,
        method: 'PUT',
        body: { ...preserved, ...changes },
      },
      c,
    );
    return null;
  }
}
