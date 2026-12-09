import { BadRequestException } from '@nestjs/common';
import {
  BasicConnector,
  ConnectorContext,
  ConnectorApplicationContext,
  ConnectorDefinition,
  ProvisionCommand,
} from '../../basic.connector';
import { definitionMetadata } from '../../connector-registration';
import { inventoryBatches } from '../../inventory-batches';
import { RemoteAction } from '../../remote-config';
import { WebServicesConnector } from '../webservices/connector';
import type { CsvConfig } from './configuration';
import { csvSnapshot } from './inventory';
import { manifest } from './manifest';

export const csvDefinition: ConnectorDefinition = definitionMetadata(manifest);

export class CsvConnector extends BasicConnector {
  readonly definition = csvDefinition;
  private readonly config: CsvConfig;
  private readonly writeback?: WebServicesConnector;
  constructor(config: CsvConfig, context: ConnectorContext) {
    super();
    this.config = structuredClone(config);
    if (config.provisioning)
      this.writeback = new WebServicesConnector(
        {
          ...config.provisioning,
          objectTypes: config.objectTypes ?? config.provisioning.objectTypes,
        },
        context,
      );
  }
  override get usesRuntimeCredential() {
    return this.writeback?.usesRuntimeCredential ?? false;
  }
  override validateRuntimeCredential() {
    this.writeback?.validateRuntimeCredential();
  }
  override configurationMetadata(application: ConnectorApplicationContext) {
    return this.writeback?.configurationMetadata(application) ?? {};
  }
  get sourceIdentity() {
    return 'csv';
  }
  override get provisioningMode(): 'manual' | 'remote' {
    return this.writeback ? 'remote' : 'manual';
  }
  override get provisioningDestination() {
    return this.writeback?.provisioningDestination ?? null;
  }
  override get requiresCredential() {
    return this.writeback?.requiresCredential ?? false;
  }
  override get creationLookupAttribute() {
    return this.writeback?.creationLookupAttribute;
  }
  override get canFindAccount() {
    return this.writeback?.canFindAccount ?? false;
  }
  override get canReadMembership() {
    return this.writeback?.canReadMembership ?? false;
  }
  override async findAccount(username: string) {
    return this.writeback ? this.writeback.findAccount(username) : super.findAccount(username);
  }
  override async readMembership(account: string, entitlement: string) {
    return this.writeback
      ? this.writeback.readMembership(account, entitlement)
      : super.readMembership(account, entitlement);
  }
  supports(action: RemoteAction, accountType?: string, entitlementType?: string) {
    return (
      action === 'aggregate' ||
      (this.writeback?.supports(action, accountType, entitlementType) ?? false)
    );
  }
  override async sampleAccounts(csv?: string) {
    const counts = new Map<string, number>();
    return csvSnapshot(csv!, this.config).accounts.filter((account) => {
      const type = account.accountType ?? 'user';
      const count = counts.get(type) ?? 0;
      counts.set(type, count + 1);
      return count < 100;
    });
  }
  async *aggregate(csv?: string) {
    if (typeof csv !== 'string') throw new BadRequestException('Choose a CSV file');
    yield* inventoryBatches(await csvSnapshot(csv, this.config));
  }
  async provision(command: ProvisionCommand): Promise<Record<string, unknown> | null> {
    if (!this.writeback)
      throw new BadRequestException('Configure CSV write-back before provisioning accounts');
    return this.writeback.provision(command);
  }
}
