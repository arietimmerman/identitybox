import { fail } from '../../configuration.validation';
export type EntraProtocolConfig = {
  type: 'entra';
  version: 1;
  workloadIdentity?: string;
  userProperties: string[];
  groupProperties: string[];
};
export function validateProtocol(value: Record<string, any>) {
  const protocol = value.protocol;

  if (
    Object.keys(protocol).some(
      (k) =>
        !['type', 'version', 'workloadIdentity', 'userProperties', 'groupProperties'].includes(k),
    )
  )
    fail('Invalid Entra protocol settings');
  if (
    value.baseUrl !== 'https://graph.microsoft.com/v1.0' ||
    value.auth !== 'oauth2' ||
    value.oauth2.scope !== 'https://graph.microsoft.com/.default' ||
    !/^https:\/\/login\.microsoftonline\.com\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/oauth2\/v2\.0\/token$/i.test(
      value.oauth2.tokenUrl,
    )
  )
    fail('Entra requires the Microsoft Graph base URL and directory token endpoint');
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.oauth2.clientId)
  )
    fail('Invalid Entra client ID');
  if (
    protocol.workloadIdentity !== undefined &&
    (typeof protocol.workloadIdentity !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(protocol.workloadIdentity))
  )
    fail('Invalid workload identity alias');
  for (const key of ['userProperties', 'groupProperties'])
    if (
      !Array.isArray(protocol[key]) ||
      protocol[key].length > 80 ||
      protocol[key].some(
        (p: unknown) => typeof p !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,199}$/.test(p),
      )
    )
      fail('Invalid Entra properties');
}
