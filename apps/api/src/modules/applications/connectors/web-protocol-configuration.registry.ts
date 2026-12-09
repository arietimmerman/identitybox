import {
  validateProtocol as scim,
  type ScimProtocolConfig,
} from './definitions/scim/protocol-configuration';
import {
  validateProtocol as entra,
  type EntraProtocolConfig,
} from './definitions/entra/protocol-configuration';
import { fail } from './configuration.validation';
export type WebProtocolConfig = ScimProtocolConfig | EntraProtocolConfig;
const validators: Readonly<Record<string, (value: Record<string, any>) => void>> = Object.freeze({
  scim,
  entra,
});
export function validateProtocolConfiguration(value: Record<string, any>) {
  const type = value.protocol.type;
  if (typeof type !== 'string' || !Object.hasOwn(validators, type))
    fail('Unsupported connector protocol');
  validators[type](value);
}
