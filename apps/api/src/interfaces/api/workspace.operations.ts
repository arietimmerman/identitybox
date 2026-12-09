import { oauthOrigin, mcpResource } from '../../modules/authentication/oauth-metadata';
import {
  Controller,
  Get,
  Delete,
  Param,
  ParseUUIDPipe,
  Req,
  Query,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuthRequest, TenantId } from '../../modules/authentication/auth.context';
import { AuthGuard } from '../../modules/authentication/auth.guard';
import { TenantContext } from '../../platform/database/tenant-context';
import { Tenant } from '../../platform/database/tenant.entity';

@Controller('tenant')
@UseGuards(AuthGuard)
export class WorkspaceController {
  constructor(private readonly context: TenantContext) {}
  @Get('mcp') connection(@TenantId() tenant: string) {
    return {
      url: mcpResource(tenant),
      transport: 'Streamable HTTP',
      authentication: 'OAuth',
      scope: 'identitybox',
    };
  }
  @Get('me') me(@TenantId() tenant: string, @Req() request: AuthRequest) {
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        const [user] = await m.query(
          `SELECT id AS "userId",identity_id AS "identityId",platform_is_admin(tenant_id,id) AS "isAdmin"
        FROM users WHERE tenant_id=$1 AND id=$2`,
          [tenant, request.userId],
        );
        const grants = await m.query(
          `SELECT p.resource,p.scope,p.object_id AS "objectId",p.tag_id AS "tagId"
        FROM platform_memberships m JOIN platform_permissions p ON p.tenant_id=m.tenant_id AND p.id=m.permission_id
        JOIN authorizations a ON a.tenant_id=p.tenant_id AND a.id=p.id
        WHERE m.tenant_id=$1 AND m.user_id=$2 AND a.status='active'`,
          [tenant, request.userId],
        );
        return {
          tenantId: tenant,
          ...user,
          grants,
          oauthClientId: request.oauthClientId ?? null,
          note: 'Permissions are enforced on each operation. Approval and review authority also depends on the assigned work item.',
        };
      },
      request.userId,
    );
  }
  @Get('mcp/connections') connections(
    @TenantId() tenant: string,
    @Req() request: AuthRequest,
    @Query('offset') rawOffset = '0',
  ) {
    const offset = Number(rawOffset);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000000)
      throw new BadRequestException('Invalid offset');
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        const [page] = await m.query(
          `WITH connections AS (
        SELECT c.id,c.name,max(t.expires_at) AS "expiresAt"
        FROM oauth_clients c JOIN auth_tokens t ON t.tenant_id=c.tenant_id AND t.oauth_client_id=c.id
        WHERE c.tenant_id=$1 AND t.user_id=$2 AND t.resource=ANY($3::text[]) AND t.expires_at>now()
        GROUP BY c.id,c.name
      ), page AS (SELECT * FROM connections ORDER BY name,id LIMIT 50 OFFSET $4)
      SELECT (SELECT count(*)::int FROM connections) AS total,
        COALESCE((SELECT jsonb_agg(page ORDER BY name,id) FROM page),'[]'::jsonb) AS items`,
          [tenant, request.userId, [mcpResource(tenant), `${oauthOrigin()}/mcp`], offset],
        );
        return { ...page, offset, limit: 50 };
      },
      request.userId,
    );
  }
  @Delete('mcp/connections/:id') disconnect(
    @TenantId() tenant: string,
    @Req() request: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        // Serializes against token exchanges for this client, without affecting other users' grants.
        await m.query('SELECT id FROM oauth_clients WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [
          tenant,
          id,
        ]);
        await m.query(
          'DELETE FROM auth_tokens WHERE tenant_id=$1 AND user_id=$2 AND oauth_client_id=$3 AND resource=ANY($4::text[])',
          [tenant, request.userId, id, [mcpResource(tenant), `${oauthOrigin()}/mcp`]],
        );
        await m.query(
          'DELETE FROM oauth_codes WHERE tenant_id=$1 AND user_id=$2 AND client_id=$3 AND resource=ANY($4::text[])',
          [tenant, request.userId, id, [mcpResource(tenant), `${oauthOrigin()}/mcp`]],
        );
        return { disconnected: true };
      },
      request.userId,
    );
  }
  @Get() async current(@TenantId() tenant: string, @Req() request: AuthRequest) {
    const value = await this.context.run(
      tenant,
      randomUUID(),
      (m) => m.findOneByOrFail(Tenant, { id: tenant }),
      request.userId,
    );
    return {
      id: value.id,
      name: value.name,
      mode: value.mode,
      sourceTenantId: value.sourceTenantId,
      snapshotAt: value.snapshotAt,
      promotedAt: value.promotedAt,
    };
  }
}
