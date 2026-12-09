import type {
  ConnectorContext,
  ConnectorApplicationContext,
  ProvisionCommand,
} from './basic.connector';
import type { AggregationSelection, InventoryBatch } from './connector.types';
import type { RemoteAction } from './remote-config';
/** Trusted provider semantics; persistence and job execution remain outside the strategy. */
export interface WebProtocol {
  readonly requiresCredential?: boolean;
  readonly usesRuntimeCredential?: boolean;
  readonly handlesAuthentication?: boolean;
  readonly defaultTransport?: typeof fetch;
  validateRuntimeCredential?(): void;
  configurationMetadata?(
    context: ConnectorContext,
    application: ConnectorApplicationContext,
  ): Record<string, unknown>;
  request?(
    url: string,
    init: RequestInit,
    send: typeof fetch,
    context: ConnectorContext,
  ): Promise<Response>;
  readonly creationLookupAttribute?: string;
  supports(action: RemoteAction): boolean;
  aggregate(
    secret: string,
    transport: typeof fetch,
    sample?: boolean,
    selection?: AggregationSelection,
  ): AsyncIterable<InventoryBatch>;
  provision(
    command: ProvisionCommand,
    secret: string,
    transport: typeof fetch,
  ): Promise<Record<string, unknown> | null>;
  findAccount?(username: string, secret: string, transport: typeof fetch): Promise<string | null>;
  readMembership?(
    accountId: string,
    entitlementId: string,
    secret: string,
    transport: typeof fetch,
  ): Promise<boolean>;
}
