import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { entitlementAcceptsAccount } from '../../../../contracts/application-object-types';
import { externalFetch, externalUrl } from '../../../../platform/security/connector-network';
import type { ConnectorContext, ConnectorDefinition, ProvisionCommand } from '../basic.connector';
import { object } from '../configuration.validation';
import { definitionMetadata } from '../connector-registration';
import type { InventoryBatch } from '../connector.types';
import { batchInventory, sampleInventory } from '../inventory-batches';
import type { RemoteAction } from '../remote-config';
import { remoteRequest, successful, type HttpRequest, type HttpResult } from '../remote-http';
import { expandAccountMappings } from './mapped-attributes';
import { validId } from './scim/protocol';
import type { ConnectorManifest, SettingsConfig } from './types';
import { WebServicesConnector } from './webservices/connector';

export type ApiSession = {
  request(
    request: HttpRequest,
    options?: { missingOkay?: boolean; beforeSend?: () => Promise<void> },
  ): Promise<HttpResult>;
};

/** Only trusted connector code supplies authentication; scripts/configuration cannot set these headers. */
export function authenticatedTransport(
  transport: typeof fetch,
  authentication: Record<string, string>,
): typeof fetch {
  for (const [name, value] of Object.entries(authentication)) {
    if (!/^[a-z0-9-]+$/i.test(name) || !value || /[\r\n]/.test(value))
      throw new BadRequestException('Invalid application credential');
  }
  try {
    new Headers(authentication);
  } catch {
    throw new BadRequestException('Invalid application credential');
  }
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    for (const [name, value] of Object.entries(authentication)) headers.set(name, value);
    return transport(input, { ...init, headers });
  };
}

/** Token requests use a separately validated, code-selected destination and never the write marker. */
export async function acquireToken(
  url: string,
  body: URLSearchParams,
  transport: typeof fetch = externalFetch,
  authentication: Record<string, string> = {},
): Promise<string> {
  const destination = externalUrl(url);
  const slash = destination.pathname.lastIndexOf('/');
  const response = await remoteRequest(
    { baseUrl: destination.origin + destination.pathname.slice(0, slash + 1), auth: 'none' },
    '',
    {
      path: destination.pathname.slice(slash + 1),
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    },
    authenticatedTransport(transport, authentication),
  );
  successful(response);
  if (
    !object(response.body) ||
    typeof response.body.access_token !== 'string' ||
    !response.body.access_token ||
    /[\r\n]/.test(response.body.access_token)
  )
    throw new BadGatewayException('Provider did not return a valid access token');
  return response.body.access_token;
}

export abstract class ApiConnector extends WebServicesConnector {
  override readonly definition: ConnectorDefinition;
  protected readonly settingsConfig: SettingsConfig;
  protected readonly settings: Record<string, string>;
  protected readonly manifest: ConnectorManifest;
  constructor(
    manifest: ConnectorManifest,
    config: SettingsConfig,
    context: ConnectorContext,
    baseUrl: string,
  ) {
    super({ baseUrl, auth: 'bearer', operations: {}, objectTypes: config.objectTypes }, context);
    this.definition = definitionMetadata(manifest);
    this.manifest = manifest;
    this.settingsConfig = structuredClone(config);
    this.settings = this.settingsConfig.settings;
  }
  override get sourceIdentity() {
    return JSON.stringify([
      this.config.baseUrl,
      ...this.manifest.fields
        .filter((field) => field.immutable)
        .map((field) => [field.key, this.settings[field.key]]),
    ]);
  }
  override supports(
    action: RemoteAction,
    accountType = 'user',
    entitlementType = 'group',
  ): boolean {
    return (
      accountType === 'user' &&
      entitlementType === 'group' &&
      this.manifest.actions.includes(action) &&
      (action !== 'assign' || entitlementAcceptsAccount(this.settingsConfig, 'group', 'user'))
    );
  }
  protected async authentication(): Promise<Record<string, string>> {
    return { Authorization: `Bearer ${this.context.secret}` };
  }
  protected async session(): Promise<ApiSession> {
    if (!this.context.secret) throw new BadRequestException('Configure the application credential');
    const authentication = await this.authentication();
    const transport = authenticatedTransport(this.transport, authentication);
    const signal = AbortSignal.timeout(60 * 60 * 1000);
    let bytes = 0,
      requests = 0;
    return {
      request: async (request, options = {}) => {
        if (++requests > 2000000) throw new BadGatewayException('Connector request limit reached');
        const response = await remoteRequest(
          { ...this.config, auth: 'none' },
          '',
          request,
          transport,
          signal,
          options.beforeSend,
        );
        successful(response, options.missingOkay);
        if (response.status !== 404) this.validateResponse(response);
        return response;
      },
    };
  }
  protected validateResponse(response: HttpResult): void {
    if (
      object(response.body) &&
      (response.body.error ||
        response.body.errorCode ||
        (Array.isArray(response.body.errors) && response.body.errors.length))
    )
      throw new BadGatewayException('Provider returned an error response');
  }
  protected abstract read(sample: boolean, session: ApiSession): AsyncIterable<InventoryBatch>;
  protected abstract write(
    command: ProvisionCommand,
    session: ApiSession,
  ): Promise<Record<string, unknown> | null>;
  override async *aggregate(): AsyncGenerator<InventoryBatch> {
    yield* batchInventory(this.read(false, await this.session()));
  }
  override async sampleAccounts() {
    return sampleInventory(this.read(true, await this.session()));
  }
  override async provision(command: ProvisionCommand) {
    if (
      !this.supports(command.action, command.accountType, command.entitlementType) ||
      (command.action as string) === 'aggregate'
    )
      throw new BadRequestException(
        `${this.manifest.label} does not support this operation or object type`,
      );
    if (command.action !== 'create') encodedId(command.externalId);
    if (command.action === 'assign' || command.action === 'unassign')
      encodedId(command.entitlementId);
    if (!object(command.attributes))
      throw new BadRequestException('Account attributes must be an object');
    const attributes = expandAccountMappings(command.attributes);
    if (command.action === 'update' && !Object.keys(attributes).length) return null;
    const result = await this.write({ ...command, attributes }, await this.session());
    if (command.action === 'create' && (!object(result) || !validId(result.id)))
      throw new BadGatewayException('Provider did not return the created account ID');
    return result;
  }
  /** All preparation and reads complete before marking a write. */
  protected async send(
    session: ApiSession,
    request: HttpRequest,
    command: ProvisionCommand,
    missingOkay = false,
  ) {
    return session.request(request, { missingOkay, beforeSend: command.beforeSend });
  }
}
export function encodedId(value: unknown): string {
  if (!validId(value)) throw new BadRequestException('A valid external ID is required');
  return encodeURIComponent(value);
}
export function responseObject(value: unknown): Record<string, any> {
  if (!object(value)) throw new BadGatewayException('Invalid provider resource');
  return value;
}
export function credentialObject(value: string): Record<string, any> {
  try {
    const result = JSON.parse(value);
    if (object(result)) return result;
  } catch {}
  throw new BadRequestException('Configure a valid JSON credential');
}
export function selectAttributes(
  attributes: Record<string, unknown>,
  allowed: readonly string[],
): Record<string, unknown> {
  if (Object.keys(attributes).some((key) => !allowed.includes(key)))
    throw new BadRequestException('Unsupported account attribute');
  return { ...attributes };
}
