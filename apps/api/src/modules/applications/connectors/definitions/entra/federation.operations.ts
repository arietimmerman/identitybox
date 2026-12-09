import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { TenantId } from '../../../../authentication/auth.context';
import { AuthGuard } from '../../../../authentication/auth.guard';
import { TenantAdminGuard } from '../../../../authentication/tenant-admin.guard';
import { entraFederationSetup } from './federation';

@Controller('connectors/entra')
@UseGuards(AuthGuard, TenantAdminGuard)
export class EntraFederationOperations {
  @Get('federation') federation(
    @TenantId() tenant: string,
    @Query('directoryId') directoryId?: string,
    @Query('clientId') clientId?: string,
  ) {
    return entraFederationSetup(tenant, directoryId, clientId);
  }
}
