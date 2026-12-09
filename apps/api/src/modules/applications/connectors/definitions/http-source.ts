import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../basic.connector';
import type { InventoryBatch, SourceAccount } from '../connector.types';
import { batchInventory, sampleInventory } from '../inventory-batches';
import type { RemoteAction, RemoteConnection } from '../remote-config';
import { remoteRequest, successful } from '../remote-http';
import { validId } from './scim/protocol';
import type { SettingsConfig } from './types';
import { WebServicesConnector } from './webservices/connector';

/** Shared bounded transport only; provider paths and response contracts stay in each connector. */
export abstract class HttpSourceConnector extends WebServicesConnector {
  protected readonly settings: Record<string, string>;
  protected readonly settingsConfig: SettingsConfig;
  constructor(config: SettingsConfig, context: ConnectorContext, connection: RemoteConnection) {
    super({ ...connection, operations: {} }, context);
    this.settings = structuredClone(config.settings);
    this.settingsConfig = structuredClone(config);
  }
  override supports(action: RemoteAction, accountType = 'user'): boolean {
    return action === 'aggregate' && accountType === 'user';
  }
  override get provisioningMode(): 'manual' | 'remote' {
    return 'manual';
  }
  override get provisioningDestination(): string | null {
    return null;
  }
  override async provision(_command: ProvisionCommand): Promise<null> {
    throw new BadRequestException('This connector imports inventory only');
  }
  protected httpCredentials() {
    return { config: this.config, secret: this.context.secret };
  }
  protected abstract read(
    sample: boolean,
    get: (path: string) => ReturnType<typeof remoteRequest>,
  ): AsyncIterable<InventoryBatch>;
  private async *snapshot(sample: boolean): AsyncGenerator<InventoryBatch> {
    const signal = AbortSignal.timeout(60 * 60 * 1000);
    let bytes = 0,
      requests = 0;
    const get = async (path: string) => {
      if (++requests > 2000000) throw new BadGatewayException('Connector request limit reached');
      const credentials = this.httpCredentials();
      const response = await remoteRequest(
        credentials.config,
        credentials.secret,
        { path, method: 'GET' },
        this.transport,
        signal,
      );
      successful(response);
      return response;
    };
    yield* this.read(sample, get);
  }
  override async *aggregate() {
    yield* batchInventory(this.snapshot(false));
  }
  override async sampleAccounts() {
    return sampleInventory(this.snapshot(true));
  }
}
export function rows(value: unknown): Record<string, any>[] {
  if (!Array.isArray(value) || value.some((r) => !r || typeof r !== 'object' || Array.isArray(r)))
    throw new BadGatewayException('Invalid provider collection');
  return value;
}
export function account(
  row: Record<string, unknown>,
  id: unknown,
  username: unknown,
  status: SourceAccount['status'] = 'unknown',
): SourceAccount {
  const externalId = typeof id === 'number' ? String(id) : id;
  if (!validId(externalId) || !validId(username))
    throw new BadGatewayException('Provider returned an invalid account ID or username');
  return { externalId, username, status, attributes: row };
}
export function nextPage(value: unknown, seen: Set<string>): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 4000 || seen.has(value))
    throw new BadGatewayException('Invalid or repeated pagination cursor');
  seen.add(value);
  if (seen.size > 1024) seen.delete(seen.values().next().value!);
  return value;
}
