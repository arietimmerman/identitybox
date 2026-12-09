import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { parseSchemaPath } from '../../../../../contracts/account-schema';
import {
  ApplicationObjectTypes,
  objectTypeKey,
  objectTypes,
  sourceKey,
} from '../../../../../contracts/application-object-types';
import { externalFetch } from '../../../../../platform/security/connector-network';
import { refreshTransform } from '../../../../../platform/transforms/refresh-transform';
import { TransformService } from '../../../../../platform/transforms/service';
import { object } from '../../configuration.validation';
import { MAX_RECORDS } from '../../connector.policy';
import { InventoryBatch } from '../../connector.types';
import { inventoryBatches } from '../../inventory-batches';
import { RemoteAction, WebServicesConfig } from '../../remote-config';
import { HttpRequest, RemoteAuthentication, remoteRequest, successful } from '../../remote-http';

export type ScriptExecutor = (code: string, context: Record<string, unknown>) => Promise<unknown>;

export function connectorScripts(tenant: string, actor: string): ScriptExecutor {
  const service = new TransformService();
  return async (code, context) =>
    (
      await refreshTransform(() =>
        service.evaluatePrepared(tenant, actor, [
          {
            target: 'result',
            value: context,
            inputs: {},
            transforms: [{ op: 'javascript', runtime: 'identitybox-js-v1', code }],
            missing: 'clear',
          },
        ]),
      )
    ).mapped.result;
}

export async function webOperation(
  config: WebServicesConfig,
  secret: string,
  action: RemoteAction,
  context: Record<string, unknown>,
  script: ScriptExecutor,
  transport: typeof fetch = externalFetch,
  signal?: AbortSignal,
  beforeSend?: () => Promise<void>,
  authentication?: RemoteAuthentication,
): Promise<unknown> {
  const operation = config.operations[action];
  if (!operation?.enabled)
    throw new BadRequestException(`Configure and enable the ${action} web service operation`);
  const path = operation.path.replace(/\{(externalId|entitlementId)\}/g, (_, key) => {
    if (typeof context[key] !== 'string' || !context[key])
      throw new BadRequestException(`Operation requires ${key}`);
    return encodeURIComponent(context[key] as string);
  });
  let request: unknown = {
    path: typeof context.next === 'string' ? context.next : path,
    method: operation.method,
    ...(!['GET', 'DELETE'].includes(operation.method) ? { body: context.attributes ?? {} } : {}),
  };
  if (operation.requestScript)
    request = await script(operation.requestScript, { ...context, action, request });
  if (
    !object(request) ||
    Object.keys(request).some((k) => !['path', 'method', 'headers', 'body'].includes(k))
  )
    throw new BadRequestException('Request script must return {path, method, headers?, body?}');
  const response = await remoteRequest(
    config,
    secret,
    request as HttpRequest,
    transport,
    signal,
    beforeSend,
    authentication,
  );
  // Handlers can inspect non-2xx responses, but cannot turn a failed write into success.
  const result = operation.responseScript
    ? await script(operation.responseScript, { ...context, action, response })
    : response.body;
  successful(response, action === 'delete' || action === 'unassign');
  return result;
}

export function validateSnapshot(
  value: unknown,
  config?: { objectTypes?: ApplicationObjectTypes },
  references = true,
): asserts value is InventoryBatch {
  const text = (v: unknown) => typeof v === 'string' && !!v.trim() && v.length <= 256;
  if (
    !object(value) ||
    !Array.isArray(value.accounts) ||
    !Array.isArray(value.authorizations) ||
    !Array.isArray(value.memberships) ||
    value.accounts.length > MAX_RECORDS ||
    value.authorizations.length > MAX_RECORDS ||
    value.memberships.length > 100000
  )
    throw new BadGatewayException(
      'Aggregation must return accounts, authorizations and memberships arrays within connector limits',
    );
  const accounts = new Set<string>(),
    groups = new Set<string>();
  for (const row of value.accounts) {
    if (
      !object(row) ||
      !text(row.externalId) ||
      !text(row.username) ||
      (row.aliases !== undefined &&
        (!Array.isArray(row.aliases) ||
          row.aliases.length > 32 ||
          row.aliases.some((v: unknown) => typeof v !== 'string' || !v || v.length > 4096))) ||
      (row.accountType !== undefined && !objectTypeKey(row.accountType)) ||
      !['active', 'disabled', 'unknown'].includes(row.status as string) ||
      !object(row.attributes) ||
      accounts.has(sourceKey((row.accountType as string) ?? 'user', row.externalId as string))
    )
      throw new BadGatewayException('Invalid or duplicate aggregate account');
    accounts.add(sourceKey((row.accountType as string) ?? 'user', row.externalId as string));
  }
  for (const row of value.authorizations) {
    if (
      !object(row) ||
      !text(row.externalId) ||
      !text(row.name) ||
      !objectTypeKey(row.kind) ||
      !object(row.attributes) ||
      groups.has(sourceKey(row.kind as string, row.externalId as string))
    )
      throw new BadGatewayException('Invalid or duplicate aggregate group');
    groups.add(sourceKey(row.kind as string, row.externalId as string));
  }
  if (config) {
    const types = objectTypes(config);
    if (
      value.accounts.some(
        (a: any) => !types.accounts.some((t) => t.key === (a.accountType ?? 'user')),
      ) ||
      value.authorizations.some((a: any) => !types.entitlements.some((t) => t.key === a.kind))
    )
      throw new BadGatewayException('Source returned an unconfigured account or entitlement type');
  }
  const edges = new Set<string>();
  for (const row of value.memberships) {
    if (
      !object(row) ||
      !(row.accountIsAlias
        ? typeof row.account === 'string' && row.account.length > 0 && row.account.length <= 4096
        : text(row.account)) ||
      !text(row.authorization) ||
      [
        'accountIsAlias',
        'skipUnknownAccount',
        'skipUnknownAuthorization',
        'inferAccountType',
        'inferEntitlementType',
      ].some((field) => row[field] !== undefined && typeof row[field] !== 'boolean') ||
      (references &&
        (!accounts.has(sourceKey((row.accountType as string) ?? 'user', row.account as string)) ||
          !groups.has(
            sourceKey((row.entitlementType as string) ?? 'group', row.authorization as string),
          )))
    )
      throw new BadGatewayException('Membership references an unknown account or group');
    const key = JSON.stringify([
      row.accountType ?? 'user',
      row.account,
      row.entitlementType ?? 'group',
      row.authorization,
    ]);
    if (edges.has(key)) throw new BadGatewayException('Duplicate aggregate membership');
    edges.add(key);
  }
}

export async function* webSnapshot(
  config: WebServicesConfig,
  secret: string,
  script: ScriptExecutor,
  transport: typeof fetch = externalFetch,
  options: {
    authentication?: RemoteAuthentication;
    deferValidation?: boolean;
    accountType?: string;
    entitlementType?: string;
    sample?: boolean;
  } = {},
): AsyncGenerator<InventoryBatch> {
  const signal = AbortSignal.timeout(60 * 60 * 1000),
    seen = new Set<string>();
  let next: string | undefined;
  let responseBytes = 0;
  for (let page = 1; page <= 100000; page++) {
    const snapshot: InventoryBatch = { accounts: [], authorizations: [], memberships: [] };
    const result = await webOperation(
      config,
      secret,
      'aggregate',
      {
        page,
        next: next ?? null,
        accountType: options.accountType,
        entitlementType: options.entitlementType,
      },
      script,
      transport,
      signal,
      undefined,
      options.authentication,
    );
    if (
      !object(result) ||
      !Array.isArray(result.accounts) ||
      !Array.isArray(result.authorizations) ||
      !Array.isArray(result.memberships)
    )
      throw new BadGatewayException('Invalid aggregation response; configure a response handler');
    for (const key of ['accounts', 'authorizations', 'memberships'] as const) {
      if (options.sample && key !== 'accounts') continue;
      const rows = result[key] as any[];
      for (const row of options.sample ? rows.slice(0, 100) : rows) {
        if (!object(row)) throw new BadGatewayException('Invalid aggregation record');
        const mapping =
          config.operations.aggregate?.typeMapping?.[
            key === 'accounts' ? 'accounts' : 'entitlements'
          ];
        if (key !== 'memberships' && mapping) {
          let value: unknown = row;
          for (const part of parseSchemaPath(mapping.attribute))
            value = object(value) && Object.hasOwn(value, part) ? value[part] : undefined;
          const type =
            mapping.rules.find(
              (rule) => value !== null && value !== undefined && rule.value === String(value),
            )?.type ?? mapping.defaultType;
          row[key === 'accounts' ? 'accountType' : 'kind'] = type;
        }
        if (key === 'accounts' && row.aliases !== undefined)
          throw new BadGatewayException('Aggregation handlers cannot supply source aliases');
        if (key === 'accounts' && options.accountType) row.accountType ??= options.accountType;
        if (key === 'authorizations' && options.entitlementType)
          row.kind ??= options.entitlementType;
        if (key === 'memberships') {
          if (
            [
              'accountIsAlias',
              'skipUnknownAccount',
              'skipUnknownAuthorization',
              'inferAccountType',
              'inferEntitlementType',
            ].some((field) => row[field] !== undefined)
          )
            throw new BadGatewayException(
              'Aggregation handlers cannot override reference validation',
            );
          if (options.accountType) row.accountType ??= options.accountType;
          if (options.entitlementType) row.entitlementType ??= options.entitlementType;
        }
        (snapshot[key] as unknown[]).push(row);
      }
      if (snapshot[key].length > (key === 'memberships' ? 100000 : MAX_RECORDS))
        throw new BadGatewayException('Aggregation limit reached');
    }
    yield* inventoryBatches(snapshot);
    if (options.sample) return;
    if (result.next === undefined || result.next === null) {
      return;
    }
    if (typeof result.next !== 'string' || !result.next || seen.has(result.next))
      throw new BadGatewayException('Invalid or repeated aggregation pagination');
    next = result.next;
    seen.add(next);
    if (seen.size > 1024) seen.delete(seen.values().next().value!);
  }
  throw new BadGatewayException('Aggregation pagination limit reached');
}
