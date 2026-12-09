import type { ConnectorContext } from './basic.connector';
import { BadRequestException } from '@nestjs/common';
import { ConnectorConfig, ConnectorType } from './config';
import { createConnector } from './connectors.registry';
import { RemoteAction, remoteActions } from './remote-config';

export async function provisionRemote(
  type: ConnectorType,
  config: ConnectorConfig,
  secret: string,
  tenant: string,
  action: string,
  externalId: string | null,
  attributes: Record<string, unknown>,
  entitlementId?: string,
  operationId?: string,
  beforeSend?: () => Promise<void>,
  types: { accountType?: string; entitlementType?: string } = {},
  database?: ConnectorContext['database'],
): Promise<Record<string, unknown> | null> {
  if (!remoteActions.includes(action as RemoteAction) || action === 'aggregate')
    throw new BadRequestException('Unsupported provisioning operation');
  return createConnector(type, config, {
    tenant,
    actor: 'system:provisioning',
    secret,
    database,
  }).provision({
    action: action as Exclude<RemoteAction, 'aggregate'>,
    externalId,
    attributes,
    entitlementId,
    operationId,
    beforeSend,
    ...types,
  });
}
