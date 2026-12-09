import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { AdministrationDashboard } from './dashboard.service';

@Controller('administration-dashboard')
@UseGuards(AuthGuard, TenantAdminGuard)
export class AdministrationDashboardController {
  constructor(private readonly dashboard: AdministrationDashboard) {}
  @Get('collection') collection(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.dashboard.collection(tenant, req.userId!);
  }
  @Post('collection') queueCollection(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.dashboard.queueCollection(tenant, req.userId!);
  }
  @Get() summary(@TenantId() tenant: string, @Req() req: AuthRequest, @Query('days') days = '7') {
    return this.dashboard.summary(tenant, req.userId!, Number(days));
  }
}
