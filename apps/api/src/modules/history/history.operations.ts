import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { ObjectHistory } from './history.service';
import { HistoryQuery } from './history.dto';

@Controller('history')
@UseGuards(AuthGuard, TenantAdminGuard)
export class HistoryController {
  constructor(private readonly history: ObjectHistory) {}
  @Get('types') types(@TenantId() t: string, @Req() r: AuthRequest) {
    return this.history.types(t, r.userId);
  }
  @Get('objects') objects(@TenantId() t: string, @Req() r: AuthRequest, @Query() q: HistoryQuery) {
    return this.history.objects(t, r.userId, q);
  }
  @Get('events') events(@TenantId() t: string, @Req() r: AuthRequest, @Query() q: HistoryQuery) {
    return this.history.list(t, r.userId, q);
  }
  @Get('state') state(@TenantId() t: string, @Req() r: AuthRequest, @Query() q: HistoryQuery) {
    return this.history.state(t, r.userId, q);
  }
  @Get('revisions/:sequence') revision(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('sequence') sequence: string,
    @Query('compare') compare?: string,
  ) {
    return this.history.revision(t, r.userId, sequence, compare);
  }
}
