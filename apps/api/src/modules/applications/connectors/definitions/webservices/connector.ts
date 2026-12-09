import { BadGatewayException, BadRequestException } from '@nestjs/common';
import {
  entitlementAcceptsAccount,
  objectTypes,
} from '../../../../../contracts/application-object-types';
import {
  credentialTarget,
  readExternalCredential,
} from '../../../../../platform/security/credential-provider';
import { externalFetch, externalUrl } from '../../../../../platform/security/connector-network';
import {
  BasicConnector,
  ConnectorContext,
  ConnectorApplicationContext,
  ConnectorDefinition,
  ProvisionCommand,
} from '../../basic.connector';
import { object } from '../../configuration.validation';
import { definitionMetadata } from '../../connector-registration';
import { InventoryBatch } from '../../connector.types';
import { batchInventory, sampleInventory } from '../../inventory-batches';
import {
  RemoteAction,
  remoteActions,
  remoteUrl,
  validateRemoteConfig,
  WebOperation,
  WebServicesConfig,
} from '../../remote-config';
import { oauthToken } from '../../remote-http';
import type { WebProtocol } from '../../web-protocol.types';
import { resolveWebProtocol } from '../../web-protocols.registry';
import { manifest } from './manifest';
import { connectorScripts, validateSnapshot, webOperation, webSnapshot } from './operations';

export const webServicesDefinition: ConnectorDefinition = definitionMetadata(manifest);

/** Protocols supply defaults; all public execution, overrides and transport policy live here. */
export class WebServicesConnector extends BasicConnector {
  readonly definition: ConnectorDefinition = webServicesDefinition;
  protected readonly config: WebServicesConfig;
  private readonly protocol: WebProtocol | undefined;
  protected readonly context: ConnectorContext;

  constructor(config: WebServicesConfig, context: ConnectorContext) {
    super();
    validateRemoteConfig('webservices', config);
    // A caller cannot change an executing connector by mutating its configuration.
    this.config = structuredClone(config);
    this.context = { ...context };
    this.protocol = resolveWebProtocol(this.config);
  }

  override get provisioningDestination(): string | null {
    return this.sourceIdentity;
  }
  override get provisioningMode(): 'manual' | 'remote' {
    return 'remote';
  }
  override get creationLookupAttribute() {
    return this.protocol?.creationLookupAttribute;
  }
  override get requiresCredential() {
    return this.protocol?.requiresCredential ?? this.config.auth !== 'none';
  }
  override get usesRuntimeCredential() {
    return this.protocol?.usesRuntimeCredential ?? false;
  }
  override validateRuntimeCredential() {
    this.protocol?.validateRuntimeCredential?.();
  }
  override configurationMetadata(application: ConnectorApplicationContext) {
    return this.protocol?.configurationMetadata?.(this.context, application) ?? {};
  }
  override get sourceIdentity() {
    // OAuth issuer changes can point at another directory even with the same API URL.
    return JSON.stringify([this.config.baseUrl, this.config.oauth2?.tokenUrl ?? null]);
  }
  override get canFindAccount() {
    return !!this.protocol?.findAccount;
  }
  override get canReadMembership() {
    return !!this.protocol?.readMembership;
  }

  supports(action: RemoteAction, accountType = 'user', entitlementType = 'group'): boolean {
    if (action !== 'aggregate') {
      const types = objectTypes(this.config);
      const membership = action === 'assign' || action === 'unassign';
      const account = types.accounts.find((t) => t.key === accountType);
      const entitlement = types.entitlements.find((t) => t.key === entitlementType);
      if (
        !account ||
        (membership &&
          (!entitlement ||
            (action === 'assign' &&
              !entitlementAcceptsAccount(this.config, entitlementType, accountType))))
      )
        return false;
      const operation = membership
        ? (entitlement?.accountOperations?.[accountType]?.[action as 'assign' | 'unassign'] ??
          entitlement?.operations?.[action])
        : account.operations?.[action];
      if (operation) return operation.enabled;
      if (this.config.operations[action]) return this.config.operations[action]!.enabled;
      if (accountType !== 'user' || (membership && entitlementType !== 'group')) return false;
    }
    if (action === 'aggregate' && !this.config.operations.aggregate && !this.protocol)
      return [...objectTypes(this.config).accounts, ...objectTypes(this.config).entitlements].some(
        (type) => type.operations?.aggregate?.enabled,
      );
    const operation = this.config.operations[action];
    if (operation) return operation.enabled;
    return this.protocol?.supports(action) ?? false;
  }

  protected require(action: RemoteAction) {
    if (!remoteActions.includes(action) || !this.supports(action))
      throw new BadRequestException(`Configure and enable the ${action} web service operation`);
    this.requireCredential();
  }

  private requireCredential() {
    if (this.requiresCredential && !this.context.secret)
      throw new BadRequestException('Configure the application credential');
  }

  /** The inherited transport validates every destination, including pagination and OAuth. */
  protected readonly transport: typeof fetch = async (input, init) => {
    const url = externalUrl(input instanceof Request ? input.url : String(input));
    const oauth = this.config.oauth2;
    if (!oauth || url.href !== new URL(oauth.tokenUrl).href)
      remoteUrl(this.config.baseUrl, url.href);
    const send = this.context.transport ?? this.protocol?.defaultTransport ?? externalFetch;
    const options: RequestInit = {
      ...init,
      redirect: 'error',
      signal: AbortSignal.any([AbortSignal.timeout(30000), ...(init?.signal ? [init.signal] : [])]),
    };
    return this.protocol?.request
      ? this.protocol.request(url.href, options, send, this.context)
      : send(url.href, options);
  };

  private async operationConnection(operation: WebOperation) {
    if (!operation.connection) return this;
    const named = this.config.connections?.[operation.connection];
    if (!named) throw new BadRequestException('Unknown operation connection');
    let secret = '';
    if (named.auth !== 'none') {
      const target = credentialTarget(this.context.tenant, named.credentialReference);
      try {
        secret = (await readExternalCredential(target.provider, target.name)) ?? '';
      } catch {
        throw new BadRequestException('Named connection credential unavailable');
      }
      if (!secret || Buffer.byteLength(secret) > 65536)
        throw new BadRequestException('Named connection credential unavailable');
    }
    const { label: _label, credentialReference: _reference, ...settings } = named;
    return new WebServicesConnector({ ...settings, operations: {} }, { ...this.context, secret });
  }
  private script() {
    return this.context.script ?? connectorScripts(this.context.tenant, this.context.actor);
  }
  private async connection() {
    // One token per execution, not per page. Nothing is cached across tenants/jobs.
    if (this.config.auth !== 'oauth2' || this.protocol?.handlesAuthentication)
      return { config: this.config, secret: this.context.secret, protocol: this.protocol };
    const token = await oauthToken(this.config, this.context.secret, this.transport);
    const { oauth2: _oauth, ...settings } = this.config;
    const config: WebServicesConfig = { ...settings, auth: 'bearer' };
    return { config, secret: token, protocol: resolveWebProtocol(config) };
  }

  override async sampleAccounts(): Promise<InventoryBatch['accounts']> {
    const accounts = await sampleInventory(this.readBatches(true));
    validateSnapshot({ accounts, authorizations: [], memberships: [] }, this.config, false);
    const order = objectTypes(this.config).accounts.map((type) => type.key);
    return accounts.sort(
      (a, b) => order.indexOf(a.accountType ?? 'user') - order.indexOf(b.accountType ?? 'user'),
    );
  }
  async *aggregate(
    _csv?: string,
    accounts?: () => AsyncIterable<InventoryBatch['accounts']>,
  ): AsyncGenerator<InventoryBatch> {
    yield* this.readBatches(false, accounts);
  }
  private async *readBatches(
    sample: boolean,
    accounts?: () => AsyncIterable<InventoryBatch['accounts']>,
  ): AsyncGenerator<InventoryBatch> {
    this.require('aggregate');
    const { config, secret, protocol } = await this.connection();
    const types = objectTypes(config);
    for (const category of ['accounts', 'entitlements'] as const) {
      if (sample && category === 'entitlements') continue;
      for (const type of types[category]) {
        if (!type.operations?.aggregate) continue;
        if (!type.operations.aggregate.enabled)
          throw new BadRequestException(
            `Enable the ${type.label} collection or remove its override`,
          );
        const executor = await this.operationConnection(type.operations.aggregate);
        const connection = executor === this ? { config, secret } : await executor.connection();
        const { connection: _connection, ...operation } = type.operations.aggregate;
        yield* batchInventory(
          webSnapshot(
            { ...connection.config, operations: { aggregate: operation } },
            connection.secret,
            this.script(),
            executor.transport,
            {
              authentication: { requiresCredential: executor.requiresCredential },
              sample,
              deferValidation: true,
              ...(category === 'accounts'
                ? { accountType: type.key }
                : { entitlementType: type.key }),
            },
          ),
        );
      }
    }
    const replacedAccounts = new Set(
      types.accounts.filter((t) => t.operations?.aggregate).map((t) => t.key),
    );
    const replacedEntitlements = new Set(
      types.entitlements.filter((t) => t.operations?.aggregate).map((t) => t.key),
    );
    const executor = config.operations.aggregate
      ? await this.operationConnection(config.operations.aggregate)
      : this;
    const connection = executor === this ? { config, secret } : await executor.connection();
    const source = config.operations.aggregate
      ? webSnapshot(
          {
            ...connection.config,
            operations: { aggregate: { ...config.operations.aggregate, connection: undefined } },
          },
          connection.secret,
          this.script(),
          executor.transport,
          {
            sample,
            deferValidation: true,
            authentication: { requiresCredential: executor.requiresCredential },
          },
        )
      : protocol?.aggregate(secret, this.transport, sample, {
          skipAccounts: replacedAccounts.has('user'),
          skipEntitlements: replacedEntitlements.has('group'),
          accounts,
        });
    if (!source) return;
    for await (const batch of batchInventory(source)) {
      batch.accounts = batch.accounts.filter((a) => !replacedAccounts.has(a.accountType ?? 'user'));
      batch.authorizations = batch.authorizations.filter((a) => !replacedEntitlements.has(a.kind));
      if (config.operations.aggregate?.typeMapping)
        for (const edge of batch.memberships) {
          if (edge.accountType === undefined) edge.inferAccountType = true;
          if (edge.entitlementType === undefined) edge.inferEntitlementType = true;
        }
      yield batch;
    }
  }
  async provision(command: ProvisionCommand): Promise<Record<string, unknown> | null> {
    const { action, externalId, attributes, entitlementId, beforeSend } = command;
    const accountType = command.accountType ?? 'user';
    const entitlementType = command.entitlementType ?? 'group';
    const types = objectTypes(this.config);
    const account = types.accounts.find((t) => t.key === accountType);
    const entitlement = types.entitlements.find((t) => t.key === entitlementType);
    if (!account || ((action === 'assign' || action === 'unassign') && !entitlement))
      throw new BadRequestException('Unknown provisioning object type');
    const membership = action === 'assign' || action === 'unassign';
    if (
      action === 'assign' &&
      !entitlementAcceptsAccount(this.config, entitlementType, accountType)
    )
      throw new BadRequestException(
        'This entitlement cannot be assigned to the selected account type',
      );
    const operation =
      (membership
        ? (entitlement?.accountOperations?.[accountType]?.[action as 'assign' | 'unassign'] ??
          entitlement?.operations?.[action])
        : account.operations?.[action]) ?? this.config.operations[action];
    if (operation?.connection) {
      const executor = await this.operationConnection(operation);
      const { connection: _connection, ...request } = operation;
      const typedConfig: WebServicesConfig = {
        ...executor.config,
        objectTypes: {
          accounts: types.accounts.map((type) => ({
            key: type.key,
            label: type.label,
            ...(type.key === accountType && !membership
              ? { operations: { [action]: request } }
              : {}),
          })),
          entitlements: types.entitlements.map((type) => ({
            key: type.key,
            label: type.label,
            accountTypes: type.accountTypes,
            ...(type.key === entitlementType && membership
              ? { operations: { [action]: request } }
              : {}),
          })),
        },
      };
      return new WebServicesConnector(typedConfig, executor.context).provision(command);
    }
    // Built-in protocol defaults only apply to users and groups. Never send other types there.
    const useDefault =
      !operation && accountType === 'user' && (!membership || entitlementType === 'group');
    if (useDefault) this.require(action);
    else {
      this.requireCredential();
      if (!operation?.enabled)
        throw new BadRequestException(
          accountType === 'user' && (!membership || entitlementType === 'group')
            ? `Configure and enable the ${action} web service operation`
            : `Configure ${action} for this object type`,
        );
    }
    if (action !== 'create' && !externalId) throw new BadRequestException('Account ID is required');
    const { config, secret, protocol } = await this.connection();
    const result =
      useDefault && !config.operations[action] && protocol
        ? await protocol.provision(command, secret, this.transport)
        : await webOperation(
            operation ? { ...config, operations: { [action]: operation } } : config,
            secret,
            action,
            {
              externalId,
              attributes,
              accountType,
              entitlementType,
              entitlementId: entitlementId ?? null,
              operationId: command.operationId ?? null,
            },
            this.script(),
            this.transport,
            undefined,
            beforeSend,
            { requiresCredential: this.requiresCredential },
          );
    if (
      action === 'create' &&
      (!object(result) ||
        typeof result.id !== 'string' ||
        !result.id.trim() ||
        result.id.length > 256)
    )
      throw new BadGatewayException(
        'Create response handler must return {id: "external account ID"}',
      );
    if (result !== null && !object(result))
      throw new BadGatewayException('Provisioning response handler must return an object or null');
    return result as Record<string, unknown> | null;
  }

  override async findAccount(username: string) {
    if (!this.canFindAccount) return super.findAccount(username);
    this.requireCredential();
    return this.protocol!.findAccount!(username, this.context.secret, this.transport);
  }
  override async readMembership(accountId: string, entitlementId: string) {
    if (!this.canReadMembership) return super.readMembership(accountId, entitlementId);
    this.requireCredential();
    return this.protocol!.readMembership!(
      accountId,
      entitlementId,
      this.context.secret,
      this.transport,
    );
  }
}
