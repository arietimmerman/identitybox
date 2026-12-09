import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { Workgroup } from './workgroup.entities';
import { WorkgroupBody } from './workgroups.dto';
import { Workgroups } from './workgroups.service';

@Controller('workgroups')
@UseGuards(AuthGuard, TenantAdminGuard)
export class WorkgroupsController {
  constructor(private readonly workgroups: Workgroups) {}
  @Get() list(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.workgroups.run(tenant, req.userId!, async (m) => {
      const groups = await m.find(Workgroup, {
        where: { tenantId: tenant },
        order: { name: 'ASC' },
      });
      return Promise.all(groups.map((group) => this.workgroups.detail(m, tenant, group.id)));
    });
  }
  @Get('directory') directory(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('search') search = '',
    @Query('offset') offset = '0',
  ) {
    return this.workgroups.directory(tenant, req.userId!, search, Number(offset));
  }
  @Get(':id') detail(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.workgroups.run(tenant, req.userId!, (m) => this.workgroups.summary(m, tenant, id));
  }
  @Get(':id/members') members(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('search') search = '',
    @Query('offset') offset = '0',
  ) {
    return this.workgroups.memberPage(tenant, req.userId!, id, search, Number(offset));
  }
  @Get(':id/candidates') candidates(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('search') search = '',
    @Query('offset') offset = '0',
  ) {
    return this.workgroups.memberPage(tenant, req.userId!, id, search, Number(offset), true);
  }
  @Get('options') options(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.workgroups.run(tenant, req.userId!, (m) =>
      m.find(Workgroup, {
        where: { tenantId: tenant },
        select: { id: true, name: true },
        order: { name: 'ASC' },
      }),
    );
  }
  @Get('selector-options') selectorOptions(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('search') search = '',
    @Query('kind') kind = 'all',
    @Query('offset') rawOffset = '0',
    @Query('category') category?: string,
  ) {
    const offset = Number(rawOffset);
    if (typeof search !== 'string') throw new BadRequestException('Invalid search text');
    return this.workgroups.selectorOptions(tenant, req.userId!, search, kind, offset, category);
  }
  @Get('selector-options/:kind/:id') selectorOption(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('kind') kind: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.workgroups.selectorOption(tenant, req.userId!, kind, id);
  }
  @Post() create(@TenantId() tenant: string, @Req() req: AuthRequest, @Body() body: WorkgroupBody) {
    return this.workgroups.save(tenant, req.userId!, body);
  }
  @Put(':id') update(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: WorkgroupBody,
  ) {
    return this.workgroups.save(tenant, req.userId!, body, id);
  }
}
