import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { batchInventory, sampleInventory } from '../../inventory-batches';
import { remoteRequest, successful } from '../../remote-http';
import { account, nextPage, rows } from '../http-source';
import { PresetScimConnector } from '../scim-preset';
import { patchSchema, validId } from '../scim/protocol';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';

export class AwsIdentityCenterConnector extends PresetScimConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    if (
      !/^https:\/\/scim\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?\/[a-zA-Z0-9_/-]+\/scim\/v2\/?$/.test(
        config.settings.baseUrl,
      )
    )
      throw new BadRequestException('Use the AWS IAM Identity Center SCIM endpoint');
    super(manifest, config, context, config.settings.baseUrl);
  }
  override async provision(command: ProvisionCommand): Promise<Record<string, unknown> | null> {
    const { action, externalId, entitlementId, beforeSend } = command;
    if (['create', 'delete', 'assign'].includes(action)) return super.provision(command);
    if (
      !this.supports(action, command.accountType, command.entitlementType) ||
      !validId(externalId)
    )
      throw new BadRequestException('Unsupported AWS account operation or invalid ID');
    let path = `Users/${encodeURIComponent(externalId)}`;
    let operations: unknown[];
    if (action === 'unassign') {
      if (!validId(entitlementId)) throw new BadRequestException('Group ID is required');
      path = `Groups/${encodeURIComponent(entitlementId)}`;
      operations = [{ op: 'remove', path: 'members', value: [{ value: externalId }] }];
    } else {
      const attributes = {
        ...command.attributes,
        ...(action === 'enable' ? { active: true } : action === 'disable' ? { active: false } : {}),
      };
      const allowed = [
        'userName',
        'active',
        'externalId',
        'displayName',
        'nickName',
        'profileUrl',
        'title',
        'userType',
        'preferredLanguage',
        'locale',
        'timezone',
        'name',
        'emails',
        'addresses',
        'phoneNumbers',
        'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User',
      ];
      if (Object.keys(attributes).some((key) => !allowed.includes(key)))
        throw new BadRequestException('Unsupported AWS user attribute');
      operations = Object.entries(attributes).map(([path, value]) => ({
        op: 'replace',
        path,
        value,
      }));
      if (!operations.length) return null;
    }
    const response = await remoteRequest(
      this.config,
      this.context.secret,
      { path, method: 'PATCH', body: { schemas: [patchSchema], Operations: operations } },
      this.transport,
      undefined,
      beforeSend,
    );
    successful(response, action === 'unassign');
    return response.body && typeof response.body === 'object' && !Array.isArray(response.body)
      ? (response.body as Record<string, unknown>)
      : null;
  }
  private async *inventory(sample: boolean): AsyncGenerator<InventoryBatch> {
    const signal = AbortSignal.timeout(60 * 60 * 1000),
      self = this;
    async function* collection(path: string) {
      const seen = new Set<string>();
      let cursor = '';
      for (let page = 0; page < 100000; page++) {
        const response = await remoteRequest(
          self.config,
          self.context.secret,
          {
            path: `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}&count=100`,
            method: 'GET',
          },
          self.transport,
          signal,
        );
        successful(response);
        const body = response.body as Record<string, unknown>;
        yield* rows(body?.Resources);
        if (sample) return;
        const next = nextPage(body.nextCursor, seen);
        if (!next) return;
        cursor = next;
      }
      throw new BadGatewayException('AWS pagination limit reached');
    }
    for await (const row of collection('Users')) {
      const user = account(
        row,
        row.id,
        row.userName,
        row.active === true ? 'active' : row.active === false ? 'disabled' : 'unknown',
      );
      yield { accounts: [user], authorizations: [], memberships: [] };
      if (!sample) {
        const filter = encodeURIComponent(`members.value eq ${JSON.stringify(user.externalId)}`);
        for await (const group of collection(`Groups?filter=${filter}`))
          yield {
            accounts: [],
            authorizations: [],
            memberships: [{ account: user.externalId, authorization: group.id }],
          };
      }
    }
    if (!sample)
      for await (const group of collection('Groups'))
        yield {
          accounts: [],
          authorizations: [
            {
              externalId: group.id,
              name: group.displayName || group.id,
              kind: 'group',
              attributes: group,
            },
          ],
          memberships: [],
        };
  }
  override async *aggregate(): AsyncGenerator<InventoryBatch> {
    yield* batchInventory(this.inventory(false));
  }
  override async sampleAccounts() {
    return sampleInventory(this.inventory(true));
  }
}
