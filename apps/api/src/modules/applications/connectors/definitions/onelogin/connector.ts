import { BadGatewayException } from '@nestjs/common';
import { externalFetch } from '../../../../../platform/security/connector-network';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { remoteRequest, successful } from '../../remote-http';
import { groupBatch, integer, memberBatch, userBatch } from '../administrative-utils';
import {
  ApiConnector,
  authenticatedTransport,
  credentialObject,
  encodedId,
  responseObject,
  selectAttributes,
  type ApiSession,
} from '../api-connector';
import { nextLink, providerEndpoint, requiredText, resourceId } from '../directory-api';
import { nextPage, rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class OneloginConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^[a-zA-Z0-9-]+\.onelogin\.com$/, /^\/api\/2\/?$/);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    OneloginConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    const k = credentialObject(this.context.secret);
    const base = new URL(this.settings.baseUrl).origin;
    const r = await remoteRequest(
      { baseUrl: base + '/auth/oauth2/v2', auth: 'none' },
      '',
      { path: 'token', method: 'POST', body: { grant_type: 'client_credentials' } },
      authenticatedTransport(this.context.transport ?? externalFetch, {
        Authorization: `Basic ${Buffer.from(requiredText(k.clientId) + ':' + requiredText(k.clientSecret)).toString('base64')}`,
      }),
    );
    successful(r);
    return { Authorization: `Bearer ${requiredText(responseObject(r.body).access_token)}` };
  }
  private async *list(s: ApiSession, path: string, sample = false) {
    let next: string | undefined = path + '?limit=100';
    const seen = new Set<string>();
    while (next) {
      const r = await s.request({ path: next, method: 'GET' });
      yield* rows(r.body);
      if (sample) return;
      next = nextPage(nextLink(r.headers.link), seen);
    }
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    for await (const u of this.list(s, 'users', sample)) {
      yield userBatch(
        u,
        u.id,
        u.email,
        Number(u.status) === 1
          ? 'active'
          : [2, 3].includes(Number(u.status))
            ? 'disabled'
            : 'unknown',
      );
      if (!sample) {
        if (!Array.isArray(u.role_ids))
          throw new BadGatewayException('OneLogin omitted role assignments');
        for (const role of u.role_ids) yield memberBatch(u.id, role);
      }
    }
    if (!sample) for await (const g of this.list(s, 'roles')) yield groupBatch(g, g.id, g.name);
  }
  override get canFindAccount() {
    return true;
  }
  override get creationLookupAttribute() {
    return 'email';
  }
  override async findAccount(username: string) {
    let id: string | null = null;
    for await (const u of this.list(await this.session(), 'users'))
      if (u.email?.toLowerCase() === username.toLowerCase()) {
        if (id) throw new BadGatewayException('Ambiguous OneLogin user');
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
    const d = responseObject(
      (await (await this.session()).request({ path: `users/${encodedId(user)}`, method: 'GET' }))
        .body,
    );
    if (!Array.isArray(d.role_ids)) throw new BadGatewayException('Missing role evidence');
    return d.role_ids.some((v: unknown) => String(v) === group);
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    if (c.action === 'assign' || c.action === 'unassign') {
      const id = integer(Number(c.externalId));
      await this.send(
        s,
        {
          path: `roles/${encodedId(c.entitlementId)}/users`,
          method: c.action === 'assign' ? 'POST' : 'DELETE',
          body: [id],
        },
        c,
      );
      return null;
    }
    const body = selectAttributes(c.attributes, [
      'email',
      'username',
      'firstname',
      'lastname',
      'department',
      'title',
      'company',
      'phone',
    ]);
    if (c.action === 'create') {
      requiredText(body.email);
      requiredText(body.username);
    }
    if (c.action === 'enable' || c.action === 'disable')
      body.status = c.action === 'enable' ? 1 : 2;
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
