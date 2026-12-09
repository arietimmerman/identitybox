import {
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
import { AuthRequest, TenantId } from './auth.context';
import { AuthGuard } from './auth.guard';
import { TenantAdminGuard } from './tenant-admin.guard';
import { OAuthClientBody } from './oauth.dto';
import { OAuthClients } from './oauth.service';
@Controller('oauth-clients')
@UseGuards(AuthGuard, TenantAdminGuard)
export class OAuthClientsController {
  constructor(private readonly clients: OAuthClients) {}
  @Get() list(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('search') search = '',
    @Query('offset') offset = '0',
  ) {
    return this.clients.list(tenant, req.userId, search, Number(offset));
  }
  @Post() create(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: OAuthClientBody,
  ) {
    return this.clients.save(tenant, req.userId, body);
  }
  @Put(':id') update(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: OAuthClientBody,
  ) {
    return this.clients.save(tenant, req.userId, body, id);
  }
  @Post(':id/rotate-secret') rotate(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.clients.rotate(tenant, req.userId, id);
  }
}
