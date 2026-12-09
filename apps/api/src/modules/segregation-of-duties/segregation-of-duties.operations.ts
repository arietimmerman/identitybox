import {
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
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { DutyPolicyBody } from './segregation-of-duties.dto';
import { SegregationOfDuties } from './segregation-of-duties.service';
@Controller('segregation-of-duties')
@UseGuards(AuthGuard, TenantAdminGuard)
export class SegregationOfDutiesController {
  constructor(private readonly service: SegregationOfDuties) {}
  @Get('policies') list(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query() query: Record<string, string>,
  ) {
    return this.service.list(tenant, req.userId, query);
  }
  @Post('policies') create(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: DutyPolicyBody,
  ) {
    return this.service.save(tenant, req.userId, body);
  }
  @Post('policies/:id') update(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DutyPolicyBody,
  ) {
    return this.service.save(tenant, req.userId, body, id);
  }
  @Get('findings') findings(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query() query: Record<string, string>,
  ) {
    return this.service.findings(tenant, req.userId, query);
  }
  @Post('scans') scan(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.service.queueScan(tenant, req.userId);
  }
}
