import type {
  RemoteAction,
  ScimConfig,
  WebOperation,
  WebServicesConfig,
} from '../modules/applications/connectors/remote-config';

export const accountActions = ['create', 'update', 'enable', 'disable', 'delete'] as const;
export const operationLabels: Record<RemoteAction, string> = {
  aggregate: 'Import accounts and access',
  create: 'Create account',
  update: 'Update account',
  enable: 'Enable account',
  disable: 'Disable account',
  delete: 'Delete account',
  assign: 'Assign entitlement',
  unassign: 'Remove entitlement',
};

/** Browser-safe conversion used by both the runtime and the shared configuration editor. */
export function scimConfiguration(config: ScimConfig): WebServicesConfig {
  const { usersPath, groupsPath, pageSize, aggregateGroups, operations, ...connection } = config;
  return {
    ...connection,
    operations: operations ?? {},
    protocol: { type: 'scim', version: 1, usersPath, groupsPath, pageSize, aggregateGroups },
  };
}

export function scimSettings(config: WebServicesConfig): ScimConfig {
  if (config.protocol?.type !== 'scim') throw new Error('SCIM settings require the SCIM protocol');
  const { type: _type, version: _version, ...settings } = config.protocol;
  const { protocol: _protocol, ...connection } = config;
  return { ...connection, ...settings };
}

export function operationTemplate(action: RemoteAction): WebOperation {
  return {
    enabled: true,
    method:
      action === 'aggregate'
        ? 'GET'
        : action === 'create' || action === 'assign'
          ? 'POST'
          : action === 'delete' || action === 'unassign'
            ? 'DELETE'
            : 'PATCH',
    path:
      action === 'aggregate' || action === 'create'
        ? 'users'
        : action === 'assign'
          ? 'groups/{entitlementId}/members'
          : action === 'unassign'
            ? 'groups/{entitlementId}/members/{externalId}'
            : 'users/{externalId}',
  };
}

export function operationAvailable(config: WebServicesConfig, action: RemoteAction): boolean {
  if (config.operations[action]) return config.operations[action]!.enabled;
  if (!config.protocol) return false;
  return !(
    config.protocol.type === 'scim' &&
    !config.protocol.aggregateGroups &&
    (action === 'assign' || action === 'unassign')
  );
}

export function inheritedOperation(config: WebServicesConfig, action: RemoteAction): string {
  if (!config.protocol) return 'Configure a request for this operation.';
  const scim = config.protocol.type === 'scim';
  const users = config.protocol.type === 'scim' ? config.protocol.usersPath : 'users';
  const groups = config.protocol.type === 'scim' ? config.protocol.groupsPath : 'groups';
  if (action === 'aggregate')
    return scim
      ? `Read ${users}, groups and direct memberships with SCIM pagination.`
      : 'Read users, groups and direct memberships with Graph pagination.';
  if (action === 'assign' || action === 'unassign')
    return scim
      ? `PATCH ${groups}/{entitlementId} with a SCIM membership change.`
      : `${action === 'assign' ? 'POST' : 'DELETE'} a Graph group membership reference.`;
  return `${action === 'create' ? 'POST' : action === 'delete' ? 'DELETE' : 'PATCH'} ${users}${action === 'create' ? '' : '/{externalId}'}${scim && ['update', 'enable', 'disable'].includes(action) ? ' using SCIM PatchOp' : ''}.${action === 'enable' || action === 'disable' ? ` Sets ${scim ? 'active' : 'accountEnabled'} to ${action === 'enable'}.` : ''}`;
}
