import { validOffset, validSearch } from '../../platform/validation/pagination';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import {
  BulkTagsBody,
  NameBody,
  PlatformPermissionBody,
  TagAssignmentBody,
} from './internal-access.dto';
import { resourceType, resources, validatePermissionScope } from './internal-access.policy';
import { InternalAccess } from './internal-access.service';

@Controller('internal-access/objects')
@UseGuards(AuthGuard)
export class AccessibleObjectsController {
  constructor(private readonly access: InternalAccess) {}
  @Get(':resource') list(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('resource') resource: string,
    @Query('search') search = '',
    @Query('offset') offset = '0',
  ) {
    return this.access.read(tenant, req.userId, resource, search, Number(offset));
  }
  @Get(':resource/:id') detail(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('resource') resource: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.access.read(tenant, req.userId, resource, '', 0, id);
  }
}

@Controller('internal-access')
@UseGuards(AuthGuard, TenantAdminGuard)
export class InternalAccessController {
  constructor(private readonly access: InternalAccess) {}
  @Get() configuration(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('search') search = '',
    @Query('offset') offset = '0',
    @Query('assignmentOffset') assignmentOffset = '0',
  ) {
    const skip = Number(offset);
    const assignmentSkip = Number(assignmentOffset);
    if (
      !validSearch(search) ||
      !validOffset(assignmentSkip, 10000000) ||
      !validOffset(skip, 10000000)
    )
      throw new BadRequestException('Invalid search or offset');
    const pattern = `%${search.replace(/[!%_]/g, '!$&')}%`;
    return this.access.run(tenant, req.userId, async (m) => ({
      tagOffset: skip,
      tagLimit: 50,
      tagTotal: (
        await m.query(
          "SELECT count(*)::int AS total FROM object_tags WHERE tenant_id=$1 AND name ILIKE $2 ESCAPE '!'",
          [tenant, pattern],
        )
      )[0].total,
      assignmentOffset: assignmentSkip,
      assignmentTotal: (
        await m.query(
          "SELECT count(*)::int AS total FROM object_tag_assignments x JOIN object_tags t ON t.tenant_id=x.tenant_id AND t.id=x.tag_id WHERE x.tenant_id=$1 AND t.name ILIKE $2 ESCAPE '!'",
          [tenant, pattern],
        )
      )[0].total,
      source: 'platform',
      platformApplication: (
        await m.query(
          "SELECT id,name FROM applications WHERE tenant_id=$1 AND connector_type='platform'",
          [tenant],
        )
      )[0],
      capabilities: resources.map((resource) => `${resource}.read`),
      tags: await m.query(
        `SELECT t.id,t.name,
          (SELECT count(*)::int FROM platform_permissions p WHERE p.tenant_id=t.tenant_id AND p.tag_id=t.id) AS permission_count,
          (SELECT count(*)::int FROM object_tag_assignments x WHERE x.tenant_id=t.tenant_id AND x.tag_id=t.id) AS object_count
          FROM object_tags t WHERE t.tenant_id=$1 AND t.name ILIKE $2 ESCAPE '!' ORDER BY t.name,t.id LIMIT 50 OFFSET $3`,
        [tenant, pattern, skip],
      ),
      assignments: await m.query(
        "SELECT x.* FROM object_tag_assignments x JOIN object_tags t ON t.tenant_id=x.tenant_id AND t.id=x.tag_id WHERE x.tenant_id=$1 AND t.name ILIKE $2 ESCAPE '!' ORDER BY x.id LIMIT 50 OFFSET $3",
        [tenant, pattern, assignmentSkip],
      ),
      objects: await m.query(
        `WITH targets AS (SELECT x.resource,x.object_id FROM object_tag_assignments x JOIN object_tags t ON t.tenant_id=x.tenant_id AND t.id=x.tag_id WHERE x.tenant_id=$1 AND t.name ILIKE $2 ESCAPE '!' ORDER BY x.id LIMIT 50 OFFSET $3)
        SELECT o.id,o.name FROM applications o JOIN targets t ON t.resource='applications' AND t.object_id=o.id WHERE o.tenant_id=$1
        UNION ALL SELECT o.id,o.display_name AS name FROM identities o JOIN targets t ON t.resource='identities' AND t.object_id=o.id WHERE o.tenant_id=$1
        UNION ALL SELECT o.id,o.username AS name FROM accounts o JOIN targets t ON t.resource='accounts' AND t.object_id=o.id WHERE o.tenant_id=$1
        UNION ALL SELECT o.id,o.name FROM roles o JOIN targets t ON t.resource='roles' AND t.object_id=o.id WHERE o.tenant_id=$1
        UNION ALL SELECT o.id,o.name FROM workgroups o JOIN targets t ON t.resource='workgroups' AND t.object_id=o.id WHERE o.tenant_id=$1`,
        [tenant, pattern, assignmentSkip],
      ),
    }));
  }
  @Get('tag-options') tagOptions(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('search') search = '',
    @Query('offset') offset = '0',
    @Query('resource') type = 'applications',
    @Query('objectId') objectId?: string,
  ) {
    const resource = resourceType(type);
    const skip = Number(offset);
    if (
      !validSearch(search) ||
      !validOffset(skip, 10000000) ||
      (objectId &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(objectId))
    )
      throw new BadRequestException('Invalid tag search');
    return this.access.run(tenant, req.userId, async (m) => {
      const params = [tenant, `%${search.replace(/[!%_]/g, '!$&')}%`];
      const [count] = await m.query(
        "SELECT count(*)::int AS total FROM object_tags WHERE tenant_id=$1 AND name ILIKE $2 ESCAPE '!'",
        params,
      );
      const items = await m.query(
        `SELECT t.id,t.name,
        (SELECT count(*)::int FROM object_tag_assignments x WHERE x.tenant_id=t.tenant_id AND x.tag_id=t.id AND x.resource=$4) AS usage,
        EXISTS(SELECT 1 FROM object_tag_assignments x WHERE x.tenant_id=t.tenant_id AND x.tag_id=t.id AND x.resource=$4 AND x.object_id=$5::uuid) AS assigned,
        (SELECT count(*)::int FROM platform_permissions p JOIN authorizations a ON a.tenant_id=p.tenant_id AND a.id=p.id WHERE p.tenant_id=t.tenant_id AND p.tag_id=t.id AND a.status='active') AS permission_count,
        (SELECT coalesce(json_agg(summary), '[]'::json) FROM (
          SELECT a.name,p.resource FROM platform_permissions p JOIN authorizations a ON a.tenant_id=p.tenant_id AND a.id=p.id
          WHERE p.tenant_id=t.tenant_id AND p.tag_id=t.id AND a.status='active' ORDER BY a.name,p.id LIMIT 10
        ) summary) AS permissions
        FROM object_tags t WHERE t.tenant_id=$1 AND t.name ILIKE $2 ESCAPE '!' ORDER BY t.name,t.id LIMIT 50 OFFSET $3`,
        [...params, skip, resource, objectId ?? null],
      );
      const assigned = objectId
        ? await m.query(
            `SELECT t.id,t.name FROM object_tags t JOIN object_tag_assignments x ON x.tenant_id=t.tenant_id AND x.tag_id=t.id WHERE x.tenant_id=$1 AND x.resource=$2 AND x.object_id=$3 ORDER BY t.name,t.id LIMIT 101`,
            [tenant, resource, objectId],
          )
        : [];
      return {
        items,
        total: count.total,
        assigned: assigned.slice(0, 100),
        assignedTruncated: assigned.length > 100,
      };
    });
  }
  @Post('bulk-tags') bulkTags(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: BulkTagsBody,
  ) {
    const resource = resourceType(body.resource);
    return this.access.mutate(tenant, req.userId, async (m) => {
      // Lock and validate every target before changing any membership. A missing/cross-tenant
      // target rejects the entire batch; existing tags and concurrent additions are preserved.
      const targets = await m.query(
        `SELECT id FROM ${resource} WHERE tenant_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
        [tenant, body.objectIds],
      );
      if (targets.length !== body.objectIds.length)
        throw new BadRequestException('Some selected objects no longer exist');
      const tags = await m.query(
        'SELECT id FROM object_tags WHERE tenant_id=$1 AND id=$2 FOR KEY SHARE',
        [tenant, body.tagId],
      );
      if (!tags.length) throw new BadRequestException('Tag no longer exists');
      const changed =
        body.operation === 'add'
          ? await m.query(
              `INSERT INTO object_tag_assignments(tenant_id,resource,object_id,tag_id) SELECT $1,$2,id,$3 FROM unnest($4::uuid[]) AS id ON CONFLICT DO NOTHING RETURNING id`,
              [tenant, resource, body.tagId, body.objectIds],
            )
          : await m.query(
              'WITH removed AS (DELETE FROM object_tag_assignments WHERE tenant_id=$1 AND resource=$2 AND tag_id=$3 AND object_id=ANY($4::uuid[]) RETURNING id) SELECT id FROM removed',
              [tenant, resource, body.tagId, body.objectIds],
            );
      return { changed: changed.length, selected: targets.length };
    });
  }
  @Post('permissions') permission(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: PlatformPermissionBody,
  ) {
    validatePermissionScope(body);
    return this.access.mutate(tenant, req.userId, async (m) => {
      const [app] = await m.query(
        "SELECT id FROM applications WHERE tenant_id=$1 AND connector_type='platform'",
        [tenant],
      );
      if (!app) throw new BadRequestException('Platform application not found');
      const [permission] = await m.query(
        `INSERT INTO authorizations(tenant_id,application_id,external_id,name,kind)
        VALUES($1,$2,gen_random_uuid()::text,$3,'group') RETURNING *`,
        [tenant, app.id, body.name.trim()],
      );
      await m.query(
        `INSERT INTO platform_permissions(id,tenant_id,capability,resource,scope,object_id,tag_id)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [
          permission.id,
          tenant,
          body.resource + '.read',
          body.resource,
          body.scope,
          body.objectId ?? null,
          body.tagId ?? null,
        ],
      );
      return permission;
    });
  }

  @Post('tags') tag(@TenantId() tenant: string, @Req() req: AuthRequest, @Body() body: NameBody) {
    return this.access.change(
      tenant,
      req.userId,
      'INSERT INTO object_tags(tenant_id,name) VALUES($1,$2) RETURNING *',
      [body.name.trim()],
    );
  }

  @Post('assignments') assignment(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: TagAssignmentBody,
  ) {
    return this.access.change(
      tenant,
      req.userId,
      'INSERT INTO object_tag_assignments(tenant_id,resource,object_id,tag_id) VALUES($1,$2,$3,$4) RETURNING *',
      [body.resource, body.objectId, body.tagId],
    );
  }
  @Delete(':collection/:id') remove(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('collection') collection: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const table = (
      {
        tags: 'object_tags',
        assignments: 'object_tag_assignments',
      } as Record<string, string>
    )[collection];
    if (!Object.hasOwn({ tags: 1, assignments: 1 }, collection))
      throw new BadRequestException('Unknown collection');
    return this.access.change(
      tenant,
      req.userId,
      `DELETE FROM ${table} WHERE tenant_id=$1 AND id=$2 RETURNING id`,
      [id],
    );
  }
}
