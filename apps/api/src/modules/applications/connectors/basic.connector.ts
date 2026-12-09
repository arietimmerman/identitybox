import { BadRequestException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { parseSchemaPath } from '../../../contracts/account-schema';
import { readPath } from '../../../platform/transforms/core';
import type { ConnectorType } from './config';
import type { InventoryBatch } from './connector.types';
import type { ScriptExecutor } from './definitions/webservices/operations';
import type { RemoteAction } from './remote-config';

export type ConnectorContext = {
  tenant: string;
  actor: string;
  secret: string;
  database?: <T>(work: (manager: EntityManager) => Promise<T>) => Promise<T>;
  transport?: typeof fetch;
  script?: ScriptExecutor;
};

export type ProvisionCommand = {
  action: Exclude<RemoteAction, 'aggregate'>;
  accountType?: string;
  entitlementType?: string;
  externalId: string | null;
  attributes: Record<string, unknown>;
  entitlementId?: string;
  operationId?: string;
  beforeSend?: () => Promise<void>;
};

export type ConnectorDefinition = {
  id: ConnectorType | 'basic';
  version: 1;
  parent?: { id: ConnectorType | 'basic'; version: 1 };
  label: string;
};

export type ConnectorApplicationContext = { applicationId: string; applicationVersion: number };

export abstract class BasicConnector {
  /** Provider-owned, public configuration details; never credentials or signed tokens. */
  configurationMetadata(_application: ConnectorApplicationContext): Record<string, unknown> {
    return {};
  }
  get usesRuntimeCredential(): boolean {
    return false;
  }
  validateRuntimeCredential(): void {}
  abstract readonly definition: ConnectorDefinition;
  abstract supports(action: RemoteAction, accountType?: string, entitlementType?: string): boolean;
  abstract aggregate(
    csv?: string,
    accounts?: () => AsyncIterable<InventoryBatch['accounts']>,
  ): AsyncIterable<InventoryBatch>;
  /** Read a bounded sample without importing inventory or changing access. */
  async sampleAccounts(_csv?: string): Promise<InventoryBatch['accounts']> {
    throw new BadRequestException('Schema detection is not supported by this connector');
  }
  abstract provision(command: ProvisionCommand): Promise<Record<string, unknown> | null>;

  get provisioningDestination(): string | null {
    return null;
  }
  get provisioningMode(): 'manual' | 'remote' {
    return 'manual';
  }
  get creationLookupAttribute(): string | undefined {
    return undefined;
  }
  /** Lookup keys use escaped account-schema paths; literal slashes and tildes must be escaped. */
  creationLookupValue(attributes: Record<string, unknown>): unknown {
    const path = this.creationLookupAttribute;
    return path ? readPath(attributes, parseSchemaPath(path)) : undefined;
  }
  get requiresCredential(): boolean {
    return false;
  }
  /** Stable source identity, independent of connector presentation and credentials. */
  abstract get sourceIdentity(): string;
  get canFindAccount(): boolean {
    return false;
  }
  get canReadMembership(): boolean {
    return false;
  }
  async findAccount(_username: string): Promise<string | null> {
    throw new BadRequestException('Connector does not support account lookup');
  }
  async readMembership(_accountId: string, _entitlementId: string): Promise<boolean> {
    throw new BadRequestException('Connector does not support membership verification');
  }
}
