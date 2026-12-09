import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { remoteRequest, successful } from '../../remote-http';
import { groupBatch, integer, memberBatch, userBatch } from '../administrative-utils';
import {
  ApiConnector,
  credentialObject,
  encodedId,
  responseObject,
  selectAttributes,
  type ApiSession,
} from '../api-connector';
import { pageLimit, providerEndpoint, requiredText, resourceId } from '../directory-api';
import { rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class DuoConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^api-[a-zA-Z0-9-]+\.duosecurity\.com$/, /^\/admin\/?$/);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    DuoConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async session(): Promise<ApiSession> {
    const k = credentialObject(this.context.secret);
    const base = new URL(this.settings.baseUrl);
    const transport: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const params = new URLSearchParams(init?.body ? String(init.body) : url.search);
      const enc = (v: string) =>
        encodeURIComponent(v).replace(
          /[!'()*]/g,
          (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
        );
      const canonical = [...params]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([a, b]) => enc(a) + '=' + enc(b))
        .join('&');
      const date = new Date().toUTCString();
      const signature = createHmac('sha1', requiredText(k.secretKey))
        .update(
          [date, init?.method ?? 'GET', url.hostname.toLowerCase(), url.pathname, canonical].join(
            '\n',
          ),
        )
        .digest('hex');
      return this.transport(input, {
        ...init,
        headers: {
          ...Object.fromEntries(new Headers(init?.headers)),
          Date: date,
          Authorization: `Basic ${Buffer.from(requiredText(k.integrationKey) + ':' + signature).toString('base64')}`,
        },
      });
    };
    return {
      request: async (request, options = {}) => {
        const r = await remoteRequest(
          { ...this.config, auth: 'none' },
          '',
          request,
          transport,
          undefined,
          options.beforeSend,
        );
        successful(r, options.missingOkay);
        if (r.status !== 404 && responseObject(r.body).stat !== 'OK')
          throw new BadGatewayException('Duo returned an error');
        return r;
      },
    };
  }
  private async *list(s: ApiSession, path: string, sample = false) {
    let offset = 0;
    for (let page = 0; ; page++) {
      pageLimit(page);
      const d = responseObject(
        (await s.request({ path: `v2/${path}?limit=100&offset=${offset}`, method: 'GET' })).body,
      );
      const list = rows(d.response);
      yield* list;
      if (sample) return;
      const m = responseObject(d.metadata);
      if (m.next_offset === undefined || m.next_offset === null) return;
      const next = integer(m.next_offset);
      if (next <= offset || !list.length) throw new BadGatewayException('Invalid Duo page');
      offset = next;
    }
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    for await (const u of this.list(s, 'users', sample))
      yield userBatch(
        u,
        u.user_id,
        u.username,
        u.status === 'active' ? 'active' : u.status === 'disabled' ? 'disabled' : 'unknown',
      );
    if (sample) return;
    for await (const g of this.list(s, 'groups')) {
      yield groupBatch(g, g.group_id, g.name);
      for await (const u of this.list(s, `groups/${encodedId(g.group_id)}/users`))
        yield memberBatch(u.user_id, g.group_id);
    }
  }
  override get canFindAccount() {
    return true;
  }
  override get creationLookupAttribute() {
    return 'username';
  }
  override async findAccount(username: string) {
    let id: string | null = null;
    for await (const u of this.list(await this.session(), 'users'))
      if (u.username === username) {
        if (id) throw new BadGatewayException('Ambiguous Duo user');
        id = resourceId(u.user_id);
      }
    return id;
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    for await (const u of this.list(await this.session(), `groups/${encodedId(group)}/users`))
      if (u.user_id === user) return true;
    return false;
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    let path = c.action === 'create' ? 'v1/users' : `v1/users/${encodedId(c.externalId)}`;
    let method = 'POST';
    let body: Record<string, unknown>;
    if (c.action === 'assign' || c.action === 'unassign') {
      path += `/groups${c.action === 'unassign' ? '/' + encodedId(c.entitlementId) : ''}`;
      method = c.action === 'assign' ? 'POST' : 'DELETE';
      body = c.action === 'assign' ? { group_id: requiredText(c.entitlementId) } : {};
    } else {
      body = selectAttributes(c.attributes, ['username', 'realname', 'email', 'status', 'notes']);
      if (c.action === 'create') requiredText(body.username);
      if (c.action === 'enable' || c.action === 'disable')
        body.status = c.action === 'enable' ? 'active' : 'disabled';
    }
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(body)) {
      if (typeof value !== 'string')
        throw new BadRequestException('Duo attributes must be strings');
      form.set(key, value);
    }
    const r = await this.send(
      s,
      {
        path,
        method,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        ...(form.size ? { body: form.toString() } : {}),
      },
      c,
      c.action === 'unassign',
    );
    return c.action === 'create'
      ? { id: resourceId(responseObject(responseObject(r.body).response).user_id) }
      : null;
  }
}
