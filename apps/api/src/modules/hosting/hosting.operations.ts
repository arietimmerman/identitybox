import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { TenantContext } from '../../platform/database/tenant-context';

class SplitBody {
  @IsString() @Length(1, 80) line!: string;
  @IsUUID() idempotencyKey!: string;
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsString() @Length(1, 120) brand?: string;
}
@Controller('tenant/hosting')
@UseGuards(AuthGuard, TenantAdminGuard)
export class HostingOperations {
  constructor(private readonly context: TenantContext) {}
  @Get() status(@TenantId() t: string, @Req() r: AuthRequest) {
    return this.context.run(
      t,
      undefined,
      async (m) => {
        const [row] = await m.query(
          'SELECT tenant_deployment_status($1) AS deployment, available_release_lines() AS lines',
          [t],
        );
        const current = row.lines.at(-1) ?? null;
        const pinned = Boolean(row.deployment?.line);
        return {
          ...row,
          currentLine: current?.id ?? null,
          pinned,
          lines: pinned ? row.lines : current ? [current] : [],
          available:
            process.env.TENANT_HOSTING_ENABLED === 'true' && !process.env.DEDICATED_TENANT_ID,
          release: process.env.PRODUCT_RELEASE ?? null,
          line: process.env.PRODUCT_RELEASE_LINE ?? current?.id ?? null,
        };
      },
      r.userId,
    );
  }
  @Post() split(@TenantId() t: string, @Req() r: AuthRequest, @Body() b: SplitBody) {
    if (process.env.TENANT_HOSTING_ENABLED !== 'true' || process.env.DEDICATED_TENANT_ID)
      throw new ServiceUnavailableException('Release-line hosting has not been configured');
    return this.context.run(
      t,
      undefined,
      async (m) => {
        const [tenant] = await m.query('SELECT name FROM tenants WHERE id=$1', [t]);
        const [row] = await m.query(
          'SELECT request_release_line($1,$2,$3,$4,$5,$6) AS deployment',
          [t, r.userId, b.idempotencyKey, b.line, tenant.name, b.name],
        );
        return row.deployment;
      },
      r.userId,
    );
  }
}
