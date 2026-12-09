import { AggregationTasks } from './aggregation-tasks.service';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { IdentityConfiguration } from '../identities/identity-configuration.service';
import { RunNowBody, ScheduleBody } from './tasks.dto';
import { Tasks } from './tasks.service';

@Controller('tasks')
@UseGuards(AuthGuard, TenantAdminGuard)
export class TasksController {
  constructor(
    private readonly tasks: Tasks,
    private readonly identities: IdentityConfiguration,
    private readonly aggregationTasks: AggregationTasks,
  ) {}
  @Get() list(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.tasks.list(tenant, req.userId!);
  }
  @Post('schedules') save(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: ScheduleBody,
  ) {
    return this.tasks.save(tenant, req.userId!, body);
  }
  @Put('schedules/:id') update(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ScheduleBody,
  ) {
    return this.tasks.save(tenant, req.userId!, { ...body, id });
  }
  @Post('schedules/:id/run') run(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RunNowBody,
  ) {
    return this.tasks.runSchedule(tenant, req.userId!, id, body.csv);
  }
  @Post('aggregations/:id/run') runAggregation(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RunNowBody,
  ) {
    return this.aggregationTasks.queue(tenant, req.userId!, id, body.csv);
  }
  @Post('aggregations/:id/retry') retryAggregation(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.aggregationTasks.retry(tenant, req.userId!, id);
  }
  @Post('identity-refresh/:id/run') runRefresh(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { identityType: string },
  ) {
    return this.identities.runRefreshTask(tenant, req.userId!, body.identityType, id);
  }
}
