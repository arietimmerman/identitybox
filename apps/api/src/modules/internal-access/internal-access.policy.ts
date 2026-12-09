import { BadRequestException } from '@nestjs/common';
import { PlatformPermissionBody } from './internal-access.dto';

export const resources = ['applications', 'identities', 'accounts', 'roles', 'workgroups'] as const;

export type Resource = (typeof resources)[number];

export function resourceType(value: string): Resource {
  if (!(resources as readonly string[]).includes(value))
    throw new BadRequestException('Unknown object type');
  return value as Resource;
}

export function validatePermissionScope(body: PlatformPermissionBody) {
  resourceType(body.resource);
  if (
    !['tenant', 'object', 'tag'].includes(body.scope) ||
    (body.scope === 'object') !== !!body.objectId ||
    (body.scope === 'tag') !== !!body.tagId
  )
    throw new BadRequestException(
      'Choose a tenant, object, or tag scope with only its corresponding target',
    );
}

// Used inside the same transaction as the read. No session/token permission cache.
export const readablePredicate = `EXISTS (SELECT 1 FROM users u WHERE u.tenant_id=$1 AND u.id=$2 AND platform_user_enabled(u.tenant_id,u.id) AND
  (platform_is_admin(u.tenant_id,u.id) OR EXISTS (SELECT 1 FROM platform_memberships m
    JOIN platform_permissions g ON g.tenant_id=m.tenant_id AND g.id=m.permission_id
    JOIN authorizations a ON a.tenant_id=g.tenant_id AND a.id=g.id
    WHERE m.tenant_id=u.tenant_id AND m.user_id=u.id AND a.status='active' AND g.resource=$3 AND g.capability=$3||'.read'
    AND (g.scope='tenant' OR (g.scope='object' AND g.object_id=o.id) OR (g.scope='tag' AND EXISTS (
      SELECT 1 FROM object_tag_assignments ot WHERE ot.tenant_id=g.tenant_id AND ot.resource=g.resource
        AND ot.object_id=o.id AND ot.tag_id=g.tag_id))))))`;
