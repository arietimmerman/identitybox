import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { encodedId, responseObject, selectAttributes, type ApiSession } from '../api-connector';
import {
  DirectoryApiConnector,
  resourceId,
  userAccount,
  requiredText,
  nextLink,
  booleanStatus,
} from '../directory-api';
import { rows, nextPage } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class WebexConnector extends DirectoryApiConnector {
  static validateSettings(c: SettingsConfig) {
    requiredText(c.settings.organizationId);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    WebexConnector.validateSettings(c);
    super(manifest, c, ctx, 'https://webexapis.com/v1');
  }
  override get creationLookupAttribute() {
    return 'emails/0';
  }
  override get canReadMembership() {
    return false;
  }
  private async *list(s: ApiSession, path: string, sample = false) {
    const seen = new Set<string>();
    let next: string | undefined = path;
    while (next) {
      const r = await s.request({ path: next, method: 'GET' });
      yield* rows(responseObject(r.body).items);
      if (sample) return;
      next = nextPage(nextLink(r.headers.link), seen);
    }
  }
  protected users(s: ApiSession, sample = false, username?: string) {
    return this.list(
      s,
      `people?orgId=${encodeURIComponent(this.settings.organizationId)}&max=100${username ? `&email=${encodeURIComponent(username)}` : ''}`,
      sample,
    );
  }
  protected groups(s: ApiSession) {
    return this.list(s, `licenses?orgId=${encodeURIComponent(this.settings.organizationId)}`);
  }
  protected async *members(_s: ApiSession, _group: string): AsyncGenerator<{ id: string }> {
    throw new BadGatewayException('Use a fresh Webex aggregation for license evidence');
  }
  protected user(r: Record<string, any>) {
    if (r.orgId !== this.settings.organizationId)
      throw new BadGatewayException('Webex organization mismatch');
    if (!Array.isArray(r.emails)) throw new BadGatewayException('Webex omitted email');
    return userAccount(r, r.id, r.emails[0], booleanStatus(r.loginEnabled));
  }
  protected override async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    if (!sample)
      for await (const g of this.groups(s))
        yield { accounts: [], authorizations: [this.group(g)], memberships: [] };
    for await (const row of this.users(s, sample)) {
      const user = this.user(row);
      if (!Array.isArray(row.licenses))
        throw new BadGatewayException('Webex omitted license evidence');
      yield {
        accounts: [user],
        authorizations: [],
        memberships: sample
          ? []
          : row.licenses.map((id: unknown) => ({
              account: user.externalId,
              authorization: resourceId(id),
            })),
      };
    }
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    const attributes = selectAttributes(c.attributes, [
      'emails',
      'displayName',
      'firstName',
      'lastName',
      'avatar',
      'department',
      'title',
      'loginEnabled',
    ]);
    if (c.action === 'create') {
      if (!Array.isArray(attributes.emails) || !attributes.emails.length)
        throw new BadRequestException('Webex creation requires emails');
      for (const email of attributes.emails) requiredText(email);
    }
    if (c.action === 'enable' || c.action === 'disable')
      attributes.loginEnabled = c.action === 'enable';
    // People PUT replaces fields; retain existing writable fields, including licenses and roles.
    let body: Record<string, unknown> = { ...attributes, orgId: this.settings.organizationId };
    if (c.action !== 'create') {
      const current = responseObject(
        (await s.request({ path: `people/${encodedId(c.externalId)}`, method: 'GET' })).body,
      );
      if (resourceId(current.id) !== c.externalId || current.orgId !== this.settings.organizationId)
        throw new BadGatewayException('Webex account scope mismatch');
      const keys = [
        'emails',
        'displayName',
        'firstName',
        'lastName',
        'avatar',
        'department',
        'title',
        'loginEnabled',
        'licenses',
        'roles',
        'phoneNumbers',
        'addresses',
        'orgId',
      ];
      body = {
        ...Object.fromEntries(
          keys.filter((k) => Object.hasOwn(current, k)).map((k) => [k, current[k]]),
        ),
        ...attributes,
      };
    }
    const r = await this.send(
      s,
      {
        path: c.action === 'create' ? 'people' : `people/${encodedId(c.externalId)}`,
        method: c.action === 'create' ? 'POST' : 'PUT',
        body,
      },
      c,
    );
    return c.action === 'create' ? { id: resourceId(responseObject(r.body).id) } : null;
  }
}
