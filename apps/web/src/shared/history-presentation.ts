const labels: Record<string, string> = {
  identities: 'Identity',
  accounts: 'Account',
  authorizations: 'Entitlement',
  applications: 'Application',
  role_assignments: 'Role assignment',
  authorization_assignments: 'Direct access assignment',
  account_authorizations: 'Observed account access',
  role_inclusions: 'Role inclusion',
  role_authorizations: 'Role entitlement',
  access_requests: 'Access request',
  access_request_items: 'Requested access',
  access_approvals: 'Approval',
  provisioning_operations: 'Provisioning operation',
  certification_items: 'Access review',
  workgroup_members: 'Workgroup membership',
};
export function historyFieldLabel(field: string) {
  return field
    .replace(/^attributes\./, '')
    .replace(/_/g, ' ')
    .replace(/\./g, ' → ')
    .replace(/^./, (c) => c.toUpperCase());
}
export function historyTypeLabel(type: string) {
  return labels[type] ?? historyFieldLabel(type);
}
export function historyActionLabel(type: string, operation: string) {
  if (type === 'account_authorizations')
    return operation === 'INSERT'
      ? 'Access observed'
      : operation === 'DELETE'
        ? 'Observed access removed'
        : 'Observation changed';
  if (type === 'role_assignments' || type === 'authorization_assignments')
    return operation === 'INSERT'
      ? 'Assignment created'
      : operation === 'DELETE'
        ? 'Assignment removed'
        : 'Assignment changed';
  return operation === 'INSERT' ? 'Created' : operation === 'DELETE' ? 'Deleted' : 'Updated';
}
