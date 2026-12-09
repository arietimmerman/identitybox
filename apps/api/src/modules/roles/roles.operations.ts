import { validOffset } from '../../platform/validation/pagination';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { Identity } from '../identities/identity.entity';
import { RoleBody } from './roles.dto';
import { Roles } from './roles.service';

@Controller('roles')
@UseGuards(AuthGuard, TenantAdminGuard)
export class RolesController {
  constructor(private readonly roles: Roles) {}
  @Get('directory') directory(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('search') search = '',
    @Query('offset') offset = '0',
    @Query('excludeId') excludeId?: string,
  ) {
    return this.roles.directory(tenant, req.userId!, search, Number(offset), excludeId);
  }
  @Get('options/identities') identities(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('search') search = '',
    @Query('offset') rawOffset = '0',
    @Query('identityType') identityType?: string,
    @Query('category') category?: string,
    @Query('excludeId') excludeId?: string,
  ) {
    if (excludeId !== undefined && (typeof excludeId !== 'string' || !isUUID(excludeId)))
      throw new BadRequestException('Invalid excluded identity');
    const offset = Number(rawOffset);
    if (!validOffset(offset, 10000000)) throw new BadRequestException('Invalid offset');
    if (typeof search !== 'string') throw new BadRequestException('Invalid search text');
    if (
      identityType !== undefined &&
      (typeof identityType !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(identityType))
    )
      throw new BadRequestException('Invalid identity type');
    if (category !== undefined && !['person', 'workload', 'device', 'other'].includes(category))
      throw new BadRequestException('Invalid identity category');
    const rawTerm = search.trim().slice(0, 200).toLowerCase();
    const term = rawTerm.replace(/[!%_]/g, '!$&');
    return this.roles.run(tenant, req.userId!, async (m) => {
      const query = m
        .createQueryBuilder(Identity, 'identity')
        .select(['identity.id', 'identity.displayName', 'identity.email'])
        .where('identity.tenant_id = :tenant', { tenant })
        .andWhere("identity.status = 'active'");
      if (excludeId) query.andWhere('identity.id <> :excludeId', { excludeId });
      if (category)
        query.andWhere(
          'EXISTS(SELECT 1 FROM identity_types t WHERE t.tenant_id=identity.tenant_id AND t.key=identity.kind AND t.category=:category)',
          { category },
        );
      if (identityType) query.andWhere('identity.kind = :kind', { kind: identityType });
      if (term.length >= 3)
        query.andWhere(
          "(identity.display_name ILIKE :search ESCAPE '!' OR identity.email ILIKE :search ESCAPE '!')",
          { search: `%${term}%` },
        );
      else if (term)
        query.andWhere(
          "(lower(identity.display_name) LIKE :search ESCAPE '!' OR lower(identity.email) LIKE :search ESCAPE '!')",
          { search: `${term}%` },
        );
      const [items, total] = await query
        .orderBy('lower(identity.display_name)', 'ASC')
        .addOrderBy('identity.id', 'ASC')
        .skip(offset)
        .take(50)
        .getManyAndCount();
      return { items, total, offset, limit: 50 };
    });
  }
  @Get('options/identities/:id') identityOption(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.roles.run(tenant, req.userId!, async (m) => {
      const identity = await m.findOne(Identity, {
        where: { tenantId: tenant, id },
        select: { id: true, displayName: true, email: true },
      });
      if (!identity) throw new NotFoundException('Identity not found');
      return identity;
    });
  }
  @Get(':id/members') members(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('search') search = '',
    @Query('offset') offset = '0',
  ) {
    return this.roles.memberPage(tenant, req.userId!, id, search, Number(offset));
  }
  @Get(':id') detail(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('includeMembers') includeMembers = 'true',
  ) {
    if (!['true', 'false'].includes(includeMembers))
      throw new BadRequestException('Invalid member detail option');
    return this.roles.detail(tenant, req.userId!, id, includeMembers === 'true');
  }
  @Post() create(@TenantId() tenant: string, @Req() req: AuthRequest, @Body() body: RoleBody) {
    return this.roles.save(tenant, req.userId!, body);
  }
  @Put(':id') update(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RoleBody,
  ) {
    return this.roles.save(tenant, req.userId!, body, id);
  }
}
