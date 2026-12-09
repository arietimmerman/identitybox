import { BadGatewayException } from '@nestjs/common';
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
import { providerEndpoint, requiredText, resourceId } from '../directory-api';
import { rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class MerakiConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^api\.meraki\.com$/, /^\/api\/v1\/?$/);
    requiredText(c.settings.organizationId);
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    MerakiConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    return { 'X-Cisco-Meraki-API-Key': requiredText(this.context.secret) };
  }
  protected async *read(sample: boolean, s: ApiSession): AsyncGenerator<InventoryBatch> {
    const all = rows(
      (
        await s.request({
          path: `organizations/${encodedId(this.settings.organizationId)}/admins`,
          method: 'GET',
        })
      ).body,
    );
    const seen = new Set<string>();
    for (const u of sample ? all.slice(0, 100) : all) {
      yield userBatch(u, u.id, u.email);
      if (sample) continue;
      const permissions = [
        {
          id: `organization:${this.settings.organizationId}:${requiredText(u.orgAccess)}`,
          name: `Organization: ${u.orgAccess}`,
        },
        ...rows(u.networks).map((n) => ({
          id: `network:${resourceId(n.id)}:${requiredText(n.access)}`,
          name: `Network ${n.id}: ${n.access}`,
        })),
      ];
      for (const p of permissions) {
        if (p.id.endsWith(':none')) continue;
        if (!seen.has(p.id)) {
          seen.add(p.id);
          yield groupBatch(p, p.id, p.name);
        }
        yield memberBatch(u.id, p.id);
      }
    }
  }
  override get canFindAccount() {
    return true;
  }
  override get creationLookupAttribute() {
    return 'email';
  }
  override async findAccount(username: string) {
    let id: string | null = null;
    for await (const b of this.read(false, await this.session()))
      for (const u of b.accounts)
        if (u.username.toLowerCase() === username.toLowerCase()) {
          if (id) throw new BadGatewayException('Ambiguous administrator');
          id = u.externalId;
        }
    return id;
  }
  protected async write(c: ProvisionCommand, s: ApiSession) {
    const body = selectAttributes(c.attributes, ['email', 'name', 'orgAccess', 'networks', 'tags']);
    if (c.action === 'create') {
      requiredText(body.email);
      requiredText(body.name);
      requiredText(body.orgAccess);
    }
    const r = await this.send(
      s,
      {
        path: `organizations/${encodedId(this.settings.organizationId)}/admins${c.action === 'create' ? '' : '/' + encodedId(c.externalId)}`,
        method: c.action === 'create' ? 'POST' : 'PUT',
        body,
      },
      c,
    );
    return c.action === 'create' ? { id: resourceId(responseObject(r.body).id) } : null;
  }
}
