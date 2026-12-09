import { validOffset } from '../../platform/validation/pagination';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { TenantForks } from './tenant-forks.service';
import { CreateForkBody, TenantModeBody, DeleteForkBody, ForkAccessBody } from './tenant-forks.dto';

@Controller('tenant/forks')
@UseGuards(AuthGuard, TenantAdminGuard)
export class TenantForksOperations {
  constructor(private readonly forks: TenantForks) {}
  @Post() create(@TenantId() t: string, @Req() r: AuthRequest, @Body() b: CreateForkBody) {
    return this.forks.create(t, r.userId, b.name, b.idempotencyKey);
  }
  @Get() list(@TenantId() t: string, @Req() r: AuthRequest, @Query('offset') raw = '0') {
    const offset = Number(raw);
    if (!validOffset(offset, 1000000)) throw new BadRequestException('Invalid offset');
    return this.forks.list(t, r.userId, offset);
  }
  @Get('capabilities') capabilities(@TenantId() t: string, @Req() r: AuthRequest) {
    return this.forks.capabilities(t, r.userId);
  }
  @Post('access') access(@TenantId() t: string, @Req() r: AuthRequest, @Body() b: ForkAccessBody) {
    return this.forks.grantAccess(t, r.userId, b.identityId);
  }
  @Post('delete') delete(@TenantId() t: string, @Req() r: AuthRequest, @Body() b: DeleteForkBody) {
    return this.forks.delete(t, r.userId, b.name);
  }
  @Post('mode') mode(@TenantId() t: string, @Req() r: AuthRequest, @Body() b: TenantModeBody) {
    return this.forks.mode(t, r.userId, b.mode);
  }
  @Post(':id/open') open(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.forks.open(t, r.userId, id);
  }
}
