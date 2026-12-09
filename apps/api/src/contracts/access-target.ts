/** The API target discriminant is independent of relational storage. */
export type AccessTarget =
  | { targetType: 'role'; targetId: string }
  | { targetType: 'authorization'; targetId: string };

export function targetColumns(target: AccessTarget) {
  return {
    targetRoleId: target.targetType === 'role' ? target.targetId : null,
    targetAuthorizationId: target.targetType === 'authorization' ? target.targetId : null,
  };
}

export function targetReference(target: AccessTarget) {
  return target.targetType === 'role'
    ? { targetRoleId: target.targetId }
    : { targetAuthorizationId: target.targetId };
}
