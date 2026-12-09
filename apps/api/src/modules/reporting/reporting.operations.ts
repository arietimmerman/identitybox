import { ValueOptionsQuery } from './reporting.dto';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { Reporting } from './reporting.service';

@Controller('reporting')
@UseGuards(AuthGuard, TenantAdminGuard)
export class ReportingController {
  constructor(private readonly reporting: Reporting) {}
  @Get('catalog') catalog(@TenantId() t: string, @Req() r: AuthRequest) {
    return this.reporting.catalog(t, r.userId);
  }
  @Get('values') values(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Query() q: ValueOptionsQuery,
  ) {
    return this.reporting.values(t, r.userId, q);
  }
  @Post('validate') validate(@TenantId() t: string, @Req() r: AuthRequest, @Body() b: any) {
    return this.reporting.validate(t, r.userId, b);
  }
  @Post('query') query(@TenantId() t: string, @Req() r: AuthRequest, @Body() b: any) {
    return this.reporting.query(t, r.userId, b);
  }
  @Post('export') export(@TenantId() t: string, @Req() r: AuthRequest, @Body() b: any) {
    return this.reporting.query(t, r.userId, b, true);
  }
}

@Controller('reports')
@UseGuards(AuthGuard, TenantAdminGuard)
export class ReportsController {
  constructor(private readonly reporting: Reporting) {}
  @Get() list(@TenantId() t: string, @Req() r: AuthRequest) {
    return this.reporting.list(t, r.userId);
  }
  @Post() create(@TenantId() t: string, @Req() r: AuthRequest, @Body() b: any) {
    return this.reporting.save(t, r.userId, b);
  }
  @Get(':id') get(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reporting.get(t, r.userId, id);
  }
  @Put(':id') update(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.reporting.save(t, r.userId, b, id);
  }
  @Delete(':id') remove(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.reporting.remove(t, r.userId, id, b);
  }
  @Post(':id/run') run(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.reporting.savedQuery(t, r.userId, id, b);
  }
  @Post(':id/export') export(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.reporting.savedQuery(t, r.userId, id, b, true);
  }
}
