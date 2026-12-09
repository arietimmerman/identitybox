import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { TenantContext } from '../../platform/database/tenant-context';
import { AuthRequest } from './auth.context';

@Injectable()
export class TenantAdminGuard implements CanActivate {
  constructor(private readonly context: TenantContext) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    if (req.anonymousDemo) return true;
    return this.context.run(
      req.headers['x-tenant-id'] as string,
      randomUUID(),
      async (manager) => {
        const [user] = await manager.query(
          'SELECT platform_is_admin(tenant_id,id) AS is_admin FROM users WHERE id=$1 AND tenant_id=$2',
          [req.userId, req.headers['x-tenant-id']],
        );
        if (!user?.is_admin)
          throw new ForbiddenException('Only tenant administrators can manage this configuration');
        return true;
      },
      req.userId,
    );
  }
}
