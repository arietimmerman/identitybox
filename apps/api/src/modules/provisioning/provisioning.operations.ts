import {
  BadRequestException,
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
import { Application } from '../applications/application.entity';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import {
  ProvisioningPreviewBody,
  ProvisionIdentityBody,
  ProvisioningPolicyBody,
} from './provisioning.dto';
import { Provisioning } from './provisioning.service';

@Controller('applications/:applicationId/provisioning')
@UseGuards(AuthGuard, TenantAdminGuard)
export class ProvisioningController {
  constructor(private readonly service: Provisioning) {}
  @Get('policy') policy(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('applicationId', ParseUUIDPipe) id: string,
  ) {
    return this.service.run(tenant, req.userId!, async (m) => {
      const app = await m.findOneBy(Application, { tenantId: tenant, id });
      if (!app) throw new BadRequestException('Application not found');
      return { policy: app.provisioningPolicy, version: app.version };
    });
  }
  @Put('policy') save(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('applicationId', ParseUUIDPipe) id: string,
    @Body() body: ProvisioningPolicyBody,
  ) {
    return this.service.savePolicy(tenant, req.userId!, id, body);
  }
  @Post('preview') preview(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('applicationId', ParseUUIDPipe) id: string,
    @Body() body: ProvisioningPreviewBody,
  ) {
    return this.service.preview(tenant, req.userId!, id, body);
  }
  @Get('operations') operations(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('applicationId', ParseUUIDPipe) id: string,
  ) {
    return this.service.operations(tenant, req.userId!, id);
  }
  @Post(':identityId/reconcile') reconcile(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('applicationId', ParseUUIDPipe) appId: string,
    @Param('identityId', ParseUUIDPipe) identityId: string,
  ) {
    return this.service.queue(tenant, req.userId!, identityId, appId);
  }
  @Post(':identityId/operations') provision(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('applicationId', ParseUUIDPipe) appId: string,
    @Param('identityId', ParseUUIDPipe) identityId: string,
    @Body() body: ProvisionIdentityBody,
  ) {
    return this.service.queue(tenant, req.userId!, identityId, appId, body.action ?? 'reconcile');
  }
  @Post('operations/:id/retry') retry(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('applicationId', ParseUUIDPipe) appId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.retry(tenant, req.userId!, id, appId);
  }
}
