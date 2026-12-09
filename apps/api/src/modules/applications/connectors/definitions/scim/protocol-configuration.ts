import { validateRemoteConfig, fail } from '../../remote-config';
export type ScimProtocolConfig = {
  type: 'scim';
  version: 1;
  usersPath: string;
  groupsPath: string;
  pageSize: number;
  aggregateGroups: boolean;
};
export function validateProtocol(value: Record<string, any>) {
  const protocol = value.protocol;

  if (
    Object.keys(protocol).some(
      (k) =>
        !['type', 'version', 'usersPath', 'groupsPath', 'pageSize', 'aggregateGroups'].includes(k),
    )
  )
    fail('Invalid SCIM protocol settings');
  const { type: _type, version: _version, ...settings } = protocol;
  validateRemoteConfig('scim', {
    baseUrl: value.baseUrl,
    auth: value.auth,
    ...(value.username !== undefined ? { username: value.username } : {}),
    ...(value.oauth2 !== undefined ? { oauth2: value.oauth2 } : {}),
    ...settings,
  });
}
