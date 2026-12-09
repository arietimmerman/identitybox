import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { entitlementAcceptsAccount } from '../../../../contracts/application-object-types';
import type { ConnectorContext, ConnectorDefinition, ProvisionCommand } from '../basic.connector';
import { object } from '../configuration.validation';
import { definitionMetadata } from '../connector-registration';
import type { InventoryBatch } from '../connector.types';
import { batchInventory, sampleInventory } from '../inventory-batches';
import type { RemoteAction } from '../remote-config';
import { remoteRequest, successful } from '../remote-http';
import { encodedId, responseObject, type ApiSession } from './api-connector';
import { account, nextPage, rows } from './http-source';
import { expandAccountMappings } from './mapped-attributes';
import { PresetScimConnector } from './scim-preset';
import { patchSchema, userSchema, validId } from './scim/protocol';
import type { ConnectorManifest, SettingsConfig } from './types';

export type ScimBehavior = {
  /** Optional provider policy, enforced after expanding mapped account paths. */
  blockedAccountAttributes?: readonly string[];
  cursorPagination?: boolean;
  /** Some providers expose a page-local lower bound rather than a stable total. */
  movingTotal?: boolean;
  patchAttributesAsObject?: boolean;
  groupDetails?: boolean;
  removeByValue?: boolean;
  lookupAttribute?: string;
  headers?: Record<string, string>;
};
/** Provider differences are explicit options in trusted definitions, never customer executable code. */
export abstract class ManagedScimConnector extends PresetScimConnector {
  override readonly definition: ConnectorDefinition;
  private readonly manifest: ConnectorManifest;
  private readonly behavior: ScimBehavior;
  constructor(
    manifest: ConnectorManifest,
    config: SettingsConfig,
    context: ConnectorContext,
    baseUrl: string,
    behavior: ScimBehavior = {},
  ) {
    super(manifest, config, context, baseUrl);
    this.definition = definitionMetadata(manifest);
    this.manifest = manifest;
    this.behavior = { ...behavior, headers: { ...behavior.headers } };
  }
  override supports(action: RemoteAction, accountType = 'user', entitlementType = 'group') {
    return (
      accountType === 'user' &&
      entitlementType === 'group' &&
      this.manifest.actions.includes(action) &&
      (action !== 'assign' || entitlementAcceptsAccount(this.config, 'group', 'user'))
    );
  }
  override get canFindAccount() {
    return true;
  }
  override get creationLookupAttribute() {
    return 'userName';
  }
  override get canReadMembership() {
    return true;
  }
  private session(): ApiSession {
    if (!this.context.secret)
      throw new BadRequestException('Configure the SCIM application credential');
    const signal = AbortSignal.timeout(60 * 60 * 1000);
    let bytes = 0,
      requests = 0;
    return {
      request: async (request, options = {}) => {
        if (++requests > 2000000) throw new BadGatewayException('SCIM request limit reached');
        const result = await remoteRequest(
          this.config,
          this.context.secret,
          {
            ...request,
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              ...this.behavior.headers,
              ...request.headers,
            },
          },
          this.transport,
          signal,
          options.beforeSend,
        );
        successful(result, options.missingOkay);
        if (
          result.status !== 404 &&
          object(result.body) &&
          (result.body.error ||
            (Array.isArray(result.body.schemas) &&
              result.body.schemas.includes('urn:ietf:params:scim:api:messages:2.0:Error')))
        )
          throw new BadGatewayException('SCIM provider returned an error response');
        return result;
      },
    };
  }
  private async *collection(
    session: ApiSession,
    resource: 'Users' | 'Groups',
    sample = false,
    filter?: string,
  ) {
    const seenCursors = new Set<string>();
    let count = 0;
    let start = 1,
      cursor: string | undefined,
      total: number | undefined;
    for (let page = 0; page < 100000; page++) {
      const query = new URLSearchParams({
        count: '100',
        ...(cursor ? { cursor } : { startIndex: String(start) }),
        ...(filter ? { filter } : {}),
      });
      const { body } = await session.request({ path: `${resource}?${query}`, method: 'GET' });
      const data = responseObject(body);
      const pageRows = rows(data.Resources);
      if (data.startIndex !== undefined && data.startIndex !== start && !cursor)
        throw new BadGatewayException('Invalid SCIM page start');
      if (data.totalResults !== undefined) {
        if (
          !Number.isInteger(data.totalResults) ||
          data.totalResults < 0 ||
          (!this.behavior.movingTotal && total !== undefined && total !== data.totalResults)
        )
          throw new BadGatewayException('SCIM collection changed during pagination');
        total = data.totalResults;
      } else if (!this.behavior.cursorPagination)
        throw new BadGatewayException('SCIM list is missing totalResults');
      for (const row of pageRows) {
        if (!validId(row.id)) throw new BadGatewayException('Invalid or repeated SCIM resource');
        count++;
        yield row;
      }
      if (sample) return;
      if (total !== undefined && count > total)
        throw new BadGatewayException('SCIM collection exceeds its total');
      const next = nextPage(data.nextCursor, seenCursors);
      if (next) {
        cursor = next;
        start += pageRows.length;
        continue;
      }
      if (this.behavior.cursorPagination || total === count) {
        if (total !== undefined && count !== total)
          throw new BadGatewayException('Incomplete SCIM cursor pagination');
        return;
      }
      if (!pageRows.length) throw new BadGatewayException('Incomplete SCIM pagination');
      start += pageRows.length;
    }
    throw new BadGatewayException('SCIM pagination limit reached');
  }
  private async groupMembers(
    session: ApiSession,
    group: Record<string, any>,
    detailLoaded = false,
  ) {
    let resource = group;
    if (this.behavior.groupDetails && !detailLoaded) {
      resource = responseObject(
        (await session.request({ path: `Groups/${encodedId(group.id)}`, method: 'GET' })).body,
      );
      if (resource.id !== group.id) throw new BadGatewayException('SCIM group detail ID mismatch');
      group.members = resource.members;
    }
    if (!Array.isArray(resource.members))
      throw new BadGatewayException('SCIM group response omitted complete membership evidence');
    return rows(resource.members).map((member) => {
      if (!validId(member.value)) throw new BadGatewayException('Invalid SCIM membership');
      return member.value as string;
    });
  }
  private async *inventory(sample: boolean): AsyncGenerator<InventoryBatch> {
    const session = this.session();
    for await (const user of this.collection(session, 'Users', sample)) {
      if (user.active !== undefined && typeof user.active !== 'boolean')
        throw new BadGatewayException('Invalid SCIM user status');
      yield {
        accounts: [
          account(
            user,
            user.id,
            user.userName,
            user.active === true ? 'active' : user.active === false ? 'disabled' : 'unknown',
          ),
        ],
        authorizations: [],
        memberships: [],
      };
    }
    if (sample) return;
    for await (const group of this.collection(session, 'Groups')) {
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
      for (const id of await this.groupMembers(session, group))
        yield {
          accounts: [],
          authorizations: [],
          memberships: [{ account: id, authorization: group.id, skipUnknownAccount: true }],
        };
    }
  }
  override async *aggregate(): AsyncGenerator<InventoryBatch> {
    yield* batchInventory(this.inventory(false));
  }
  override async sampleAccounts() {
    return sampleInventory(this.inventory(true));
  }
  override async findAccount(username: string) {
    if (!validId(username)) throw new BadRequestException('Invalid lookup username');
    let found: string | null = null;
    for await (const user of this.collection(
      this.session(),
      'Users',
      false,
      `${this.behavior.lookupAttribute ?? 'userName'} eq ${JSON.stringify(username)}`,
    )) {
      if (found !== null) throw new BadGatewayException('SCIM account lookup is ambiguous');
      found = user.id;
    }
    return found;
  }
  override async readMembership(accountId: string, entitlementId: string) {
    encodedId(accountId);
    encodedId(entitlementId);
    const session = this.session();
    if (this.behavior.groupDetails) {
      const response = await session.request(
        { path: `Groups/${encodedId(entitlementId)}`, method: 'GET' },
        { missingOkay: true },
      );
      return (
        response.status !== 404 &&
        (await this.groupMembers(session, responseObject(response.body), true)).includes(accountId)
      );
    }
    for await (const group of this.collection(session, 'Groups'))
      if (group.id === entitlementId)
        return (await this.groupMembers(session, group)).includes(accountId);
    return false;
  }
  override async provision(command: ProvisionCommand) {
    if (
      !this.supports(command.action, command.accountType, command.entitlementType) ||
      (command.action as string) === 'aggregate'
    )
      throw new BadRequestException(
        `${this.manifest.label} does not support this operation or object type`,
      );
    if (!object(command.attributes))
      throw new BadRequestException('Account attributes must be an object');
    command = { ...command, attributes: expandAccountMappings(command.attributes) };
    if (
      this.behavior.blockedAccountAttributes?.some((key) => Object.hasOwn(command.attributes, key))
    )
      throw new BadRequestException('This connector does not provision credential attributes');
    const { action, externalId, entitlementId } = command;
    let path = action === 'create' ? 'Users' : `Users/${encodedId(externalId)}`;
    let method = action === 'create' ? 'POST' : action === 'delete' ? 'DELETE' : 'PATCH';
    let body: unknown;
    if (action === 'create') {
      if (!validId(command.attributes.userName))
        throw new BadRequestException('SCIM creation requires userName');
      body = {
        schemas: [userSchema],
        ...command.attributes,
        active: command.attributes.active ?? true,
      };
    } else if (action === 'assign' || action === 'unassign') {
      path = `Groups/${encodedId(entitlementId)}`;
      body = {
        schemas: [patchSchema],
        Operations: [
          {
            op: action === 'assign' ? 'add' : 'remove',
            path:
              action === 'unassign' && !this.behavior.removeByValue
                ? `members[value eq ${JSON.stringify(externalId)}]`
                : 'members',
            ...(action === 'assign' || this.behavior.removeByValue
              ? { value: [{ value: externalId }] }
              : {}),
          },
        ],
      };
    } else if (action !== 'delete') {
      const attributes = {
        ...command.attributes,
        ...(action === 'enable' ? { active: true } : action === 'disable' ? { active: false } : {}),
      };
      if (['id', 'meta', 'schemas', 'groups'].some((key) => Object.hasOwn(attributes, key)))
        throw new BadRequestException('SCIM update includes immutable or read-only fields');
      if (!Object.keys(attributes).length) return null;
      body = {
        schemas: [patchSchema],
        Operations: this.behavior.patchAttributesAsObject
          ? [{ op: 'replace', value: attributes }]
          : Object.entries(attributes).map(([path, value]) => ({ op: 'replace', path, value })),
      };
    }
    const response = await this.session().request(
      { path, method, body },
      { beforeSend: command.beforeSend, missingOkay: action === 'delete' || action === 'unassign' },
    );
    if (response.status === 404) return null;
    if (action === 'create') {
      const result = responseObject(response.body);
      if (!validId(result.id))
        throw new BadGatewayException('SCIM did not return the created account ID');
      return result;
    }
    return response.body === null ? null : responseObject(response.body);
  }
}
