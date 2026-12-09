import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { AccountEntitlementsQuery, AccountQuery, CorrelateAccount } from './accounts.dto';
import { Accounts } from './accounts.service';

@Controller('accounts')
@UseGuards(AuthGuard, TenantAdminGuard)
export class AccountsController {
  constructor(private readonly accounts: Accounts) {}
  @Get() list(@TenantId() tenant: string, @Req() req: AuthRequest, @Query() query: AccountQuery) {
    return this.accounts.list(tenant, req.userId!, query);
  }
  @Get(':id/entitlements') entitlements(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: AccountEntitlementsQuery,
  ) {
    return this.accounts.entitlements(tenant, req.userId!, id, query);
  }
  @Put(':id/correlation') correlate(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CorrelateAccount,
  ) {
    return this.accounts.correlate(tenant, req.userId!, id, body);
  }
}
