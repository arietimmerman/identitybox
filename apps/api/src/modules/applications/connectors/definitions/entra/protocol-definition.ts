import { externalFetch } from '../../../../../platform/security/connector-network';
import { entraRequest } from './authentication';
import { entraFederationSetup } from './federation';
import { identityboxWorkloadAlias } from './federation-contract';
import { workloadDiscovery } from '../../../../../platform/security/workload-issuer';
import type { EntraConfig } from './configuration';
import type { WebServicesConfig } from '../../remote-config';
import { entraFindUser, entraMembership, entraProvision, entraSnapshot } from './protocol';
import type { WebProtocol } from '../../web-protocol.types';
export function createProtocol(config: WebServicesConfig): WebProtocol {
  const protocol = config.protocol as Extract<
    NonNullable<WebServicesConfig['protocol']>,
    { type: 'entra' }
  >;
  const entra: EntraConfig = {
    objectTypes: config.objectTypes,
    directoryId: new URL(config.oauth2!.tokenUrl).pathname.split('/')[1],
    clientId: config.oauth2!.clientId,
    userProperties: protocol.userProperties,
    groupProperties: protocol.groupProperties,
  };
  return {
    requiresCredential: !protocol.workloadIdentity,
    usesRuntimeCredential: !!protocol.workloadIdentity,
    handlesAuthentication: true,
    defaultTransport: externalFetch,
    request: entraRequest(config),
    validateRuntimeCredential: () => {
      if (protocol.workloadIdentity === identityboxWorkloadAlias) workloadDiscovery();
    },
    configurationMetadata: (context, application) =>
      protocol.workloadIdentity === identityboxWorkloadAlias
        ? {
            federation: {
              ...application,
              ...entraFederationSetup(context.tenant, entra.directoryId, entra.clientId),
            },
          }
        : {},
    creationLookupAttribute: 'userPrincipalName',
    supports: () => true,
    aggregate: (secret, transport, sample, selection) =>
      entraSnapshot(entra, secret, transport, sample, selection),
    provision: (command, secret, transport) =>
      entraProvision(
        entra,
        secret,
        command.action,
        command.externalId,
        command.attributes,
        command.entitlementId,
        transport,
        command.beforeSend,
      ),
    findAccount: (username, secret, transport) => entraFindUser(entra, secret, username, transport),
    readMembership: (accountId, entitlementId, secret, transport) =>
      entraMembership(entra, secret, accountId, entitlementId, transport),
  };
}
