import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { groupBatch, memberBatch, userBatch } from '../administrative-utils';
import {
  ApiConnector,
  encodedId,
  responseObject,
  selectAttributes,
  type ApiSession,
} from '../api-connector';
import { booleanStatus, providerEndpoint, requiredText, resourceId } from '../directory-api';
import { nextPage, rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class PingoneConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(
      c.settings.baseUrl,
      /^api\.pingone\.(com|eu|asia|com\.au|ca)$/,
      /^\/v1\/environments\/[a-zA-Z0-9-]+\/?$/,
    );
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    PingoneConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  private async *list(s: ApiSession, path: string, key: string, sample = false) {
    let next: string | undefined = path + (path.includes('?') ? '&' : '?') + 'limit=100';
    const seen = new Set<string>();
    while (next) {
      const d = responseObject((await s.request({ path: next, method: 'GET' })).body);
      yield* rows(responseObject(d._embedded)[key]);
      if (sample) return;
      next = nextPage(d._links?.next?.href, seen);
    }
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    for await (const u of this.list(s, 'users', 'users', sample)) {
      yield userBatch(u, u.id, u.username, booleanStatus(u.enabled));
      if (!sample)
        for await (const g of this.list(
          s,
          `users/${encodedId(u.id)}/memberOfGroups`,
          'groupMemberships',
        )) {
          if (g.type === 'DIRECT') yield memberBatch(u.id, g.id);
        }
    }
    if (!sample)
      for await (const g of this.list(s, 'groups', 'groups')) yield groupBatch(g, g.id, g.name);
  }
  override get canFindAccount() {
    return true;
  }
  override get creationLookupAttribute() {
    return 'username';
  }
  override async findAccount(username: string) {
    let id: string | null = null;
    for await (const u of this.list(
      await this.session(),
      `users?filter=${encodeURIComponent('username eq ' + JSON.stringify(username))}`,
      'users',
    )) {
      if (id) throw new BadGatewayException('Ambiguous PingOne user');
      id = resourceId(u.id);
    }
    return id;
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    for await (const g of this.list(
      await this.session(),
      `users/${encodedId(user)}/memberOfGroups`,
      'groupMemberships',
    ))
      if (g.id === group && g.type === 'DIRECT') return true;
    return false;
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    if (c.action === 'assign' || c.action === 'unassign') {
      const g = responseObject(
        (await s.request({ path: `groups/${encodedId(c.entitlementId)}`, method: 'GET' })).body,
      );
      if (g.userFilter || g.external)
        throw new BadRequestException('Dynamic or external PingOne groups are read-only');
      await this.send(
        s,
        {
          path: `users/${encodedId(c.externalId)}/memberOfGroups${c.action === 'unassign' ? '/' + encodedId(c.entitlementId) : ''}`,
          method: c.action === 'assign' ? 'POST' : 'DELETE',
          ...(c.action === 'assign' ? { body: { id: c.entitlementId } } : {}),
        },
        c,
        c.action === 'unassign',
      );
      return null;
    }
    if (c.action === 'enable' || c.action === 'disable') {
      await this.send(
        s,
        {
          path: `users/${encodedId(c.externalId)}/enabled`,
          method: 'PUT',
          body: { enabled: c.action === 'enable' },
        },
        c,
      );
      return null;
    }
    const body = selectAttributes(c.attributes, [
      'username',
      'email',
      'name',
      'population',
      'externalId',
      'title',
      'department',
      'preferredLanguage',
      'locale',
      'timezone',
    ]);
    if (c.action === 'create') {
      requiredText(body.username);
      requiredText(responseObject(body.population).id);
    }
    const r = await this.send(
      s,
      {
        path: c.action === 'create' ? 'users' : `users/${encodedId(c.externalId)}`,
        method: c.action === 'create' ? 'POST' : 'PATCH',
        body,
      },
      c,
    );
    return c.action === 'create' ? { id: resourceId(responseObject(r.body).id) } : null;
  }
}
