import type { WebServicesConfig } from './remote-config';
import type { WebProtocol } from './web-protocol.types';
import { createProtocol as scim } from './definitions/scim/protocol-definition';
import { createProtocol as entra } from './definitions/entra/protocol-definition';
type ProtocolType = NonNullable<WebServicesConfig['protocol']>['type'];
const protocols: Readonly<Record<ProtocolType, (config: WebServicesConfig) => WebProtocol>> =
  Object.freeze({ scim, entra });
export function resolveWebProtocol(config: WebServicesConfig): WebProtocol | undefined {
  return config.protocol ? protocols[config.protocol.type](config) : undefined;
}
