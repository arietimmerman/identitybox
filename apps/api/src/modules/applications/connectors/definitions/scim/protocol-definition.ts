import type { ScimConfig, WebServicesConfig } from '../../remote-config';
import { scimProvision, scimSnapshot } from './protocol';
import type { WebProtocol } from '../../web-protocol.types';
export function createProtocol(config: WebServicesConfig): WebProtocol {
  const {
    type: _type,
    version: _version,
    ...settings
  } = config.protocol as Extract<NonNullable<WebServicesConfig['protocol']>, { type: 'scim' }>;
  const { operations: _operations, protocol: _protocol, ...connection } = config;
  const scim: ScimConfig = { ...connection, ...settings };
  return {
    supports: (action) => scim.aggregateGroups || (action !== 'assign' && action !== 'unassign'),
    aggregate: (secret, transport, sample, selection) =>
      scimSnapshot(scim, secret, transport, sample, selection),
    provision: (command, secret, transport) =>
      scimProvision(
        scim,
        secret,
        command.action,
        command.externalId,
        command.attributes,
        command.entitlementId,
        transport,
        command.beforeSend,
      ),
  };
}
