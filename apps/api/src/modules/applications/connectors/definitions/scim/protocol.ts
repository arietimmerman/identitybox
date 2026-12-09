import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { externalFetch } from '../../../../../platform/security/connector-network';
import { object } from '../../configuration.validation';
import { AggregationSelection, InventoryBatch } from '../../connector.types';
import { ScimConfig } from '../../remote-config';
import { remoteRequest, successful } from '../../remote-http';

export const patchSchema = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';

export const userSchema = 'urn:ietf:params:scim:schemas:core:2.0:User';

export const validId = (v: unknown): v is string =>
  typeof v === 'string' && !!v.trim() && v.length <= 256 && !['.', '..'].includes(v);

export async function* scimSnapshot(
  config: ScimConfig,
  secret: string,
  transport: typeof fetch = externalFetch,
  sample = false,
  selection: AggregationSelection = {},
): AsyncGenerator<InventoryBatch> {
  const signal = AbortSignal.timeout(60 * 60 * 1000);
  async function* collection(path: string) {
    let count = 0,
      total: number | undefined;
    for (let page = 0, start = 1; page < 100000; page++) {
      const response = await remoteRequest(
        config,
        secret,
        {
          path: `${path}?startIndex=${start}&count=${sample ? Math.min(config.pageSize, 100) : config.pageSize}`,
          method: 'GET',
          headers: { Accept: 'application/scim+json' },
        },
        transport,
        signal,
      );
      successful(response);
      const body = response.body;
      if (
        !object(body) ||
        !Array.isArray(body.Resources) ||
        !Number.isInteger(body.totalResults) ||
        (body.totalResults as number) < 0 ||
        (body.startIndex !== undefined && body.startIndex !== start)
      )
        throw new BadGatewayException('Invalid SCIM list response');
      if (total !== undefined && total !== body.totalResults)
        throw new BadGatewayException(
          'SCIM inventory changed during pagination; retry aggregation',
        );
      total = body.totalResults as number;
      count += body.Resources.length;
      if (count > total) throw new BadGatewayException('SCIM inventory exceeds its total');
      for (const resource of sample ? body.Resources.slice(0, 100) : body.Resources) {
        if (!object(resource) || !validId(resource.id))
          throw new BadGatewayException('Invalid SCIM resource');
        yield resource;
      }
      if (sample || count === total) return;
      if (!body.Resources.length) throw new BadGatewayException('Incomplete SCIM pagination');
      start += body.Resources.length;
    }
    throw new BadGatewayException('SCIM pagination limit reached');
  }
  if (!selection.skipAccounts)
    for await (const user of collection(config.usersPath)) {
      if (
        !validId(user.userName) ||
        (user.active !== undefined && typeof user.active !== 'boolean')
      )
        throw new BadGatewayException('Invalid SCIM user');
      yield {
        accounts: [
          {
            externalId: user.id as string,
            username: user.userName,
            status:
              user.active === true ? 'active' : user.active === false ? 'disabled' : 'unknown',
            attributes: user,
          },
        ],
        authorizations: [],
        memberships: [],
      };
    }
  if (!sample && config.aggregateGroups && !selection.skipEntitlements)
    for await (const group of collection(config.groupsPath)) {
      if (group.members !== undefined && !Array.isArray(group.members))
        throw new BadGatewayException('Invalid SCIM group members');
      yield {
        accounts: [],
        authorizations: [
          {
            externalId: group.id as string,
            name: validId(group.displayName) ? group.displayName : (group.id as string),
            kind: 'group',
            attributes: group,
          },
        ],
        memberships: [],
      };
      for (const member of (group.members ?? []) as unknown[]) {
        if (!object(member) || !validId(member.value))
          throw new BadGatewayException('Invalid SCIM membership');
        yield {
          accounts: [],
          authorizations: [],
          memberships: [
            { account: member.value, authorization: group.id as string, skipUnknownAccount: true },
          ],
        };
      }
    }
}

export async function scimProvision(
  config: ScimConfig,
  secret: string,
  action: string,
  externalId: string | null,
  attributes: Record<string, unknown>,
  entitlementId?: string,
  transport: typeof fetch = externalFetch,
  beforeSend?: () => Promise<void>,
): Promise<Record<string, unknown> | null> {
  if (!['create', 'update', 'enable', 'disable', 'delete', 'assign', 'unassign'].includes(action))
    throw new BadRequestException('Unsupported SCIM operation');
  if (action !== 'create' && !validId(externalId))
    throw new BadRequestException('Account ID is required');
  let path = config.usersPath + (action === 'create' ? '' : '/' + encodeURIComponent(externalId!));
  let method = action === 'create' ? 'POST' : action === 'delete' ? 'DELETE' : 'PATCH';
  let body: unknown;
  if (action === 'assign' || action === 'unassign') {
    if (!config.aggregateGroups || !validId(entitlementId))
      throw new BadRequestException('Configure SCIM groups before provisioning memberships');
    path = config.groupsPath + '/' + encodeURIComponent(entitlementId);
    body = {
      schemas: [patchSchema],
      Operations: [
        action === 'assign'
          ? { op: 'add', path: 'members', value: [{ value: externalId }] }
          : { op: 'remove', path: `members[value eq ${JSON.stringify(externalId)}]` },
      ],
    };
  } else if (action === 'create') {
    if (!validId(attributes.userName))
      throw new BadRequestException('SCIM creation requires userName');
    body = { schemas: [userSchema], active: true, ...attributes };
  } else if (action !== 'delete') {
    const value =
      action === 'enable'
        ? { ...attributes, active: true }
        : action === 'disable'
          ? { ...attributes, active: false }
          : attributes;
    if (!Object.keys(value).length) return null;
    body = { schemas: [patchSchema], Operations: [{ op: 'replace', value }] };
  }
  const result = await remoteRequest(
    config,
    secret,
    {
      path,
      method,
      body,
      headers: { Accept: 'application/scim+json', 'Content-Type': 'application/scim+json' },
    },
    transport,
    undefined,
    beforeSend,
  );
  successful(result, action === 'delete' || action === 'unassign');
  if (action === 'create' && (!object(result.body) || !validId(result.body.id)))
    throw new BadGatewayException('SCIM did not return the created account ID');
  return object(result.body) ? result.body : null;
}
