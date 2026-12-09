import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  UnauthorizedException,
  NotFoundException,
} from '@nestjs/common';
import { IsUUID } from 'class-validator';
import { timingSafeEqual } from 'node:crypto';
import { Request } from 'express';
import { TenantContext } from '../../platform/database/tenant-context';
import { AuthService } from '../authentication/auth.service';
class OpenDeploymentBody {
  @IsUUID() tenantId!: string;
  @IsUUID() managerId!: string;
}
@Controller('auth/hosting')
export class HostingController {
  constructor(
    private readonly context: TenantContext,
    private readonly auth: AuthService,
  ) {}
  private authorize(req: Request) {
    if (!process.env.DEDICATED_TENANT_ID && !process.env.PRODUCT_RELEASE_LINE)
      throw new NotFoundException();
    const expected = process.env.HOSTING_CONTROL_TOKEN ?? '';
    const received = req.headers['x-hosting-token'];
    if (
      !expected ||
      typeof received !== 'string' ||
      Buffer.byteLength(received) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(received), Buffer.from(expected))
    )
      throw new UnauthorizedException();
  }
  @Get('health') async health(@Req() req: Request) {
    this.authorize(req);
    if (process.env.PRODUCT_RELEASE_LINE)
      return { line: process.env.PRODUCT_RELEASE_LINE, release: process.env.PRODUCT_RELEASE };
    return this.context.run(process.env.DEDICATED_TENANT_ID!, undefined, async (m) => {
      const [deployment] = await m.query('SELECT tenant_deployment_status($1) AS value', [
        process.env.DEDICATED_TENANT_ID,
      ]);
      return {
        tenantId: process.env.DEDICATED_TENANT_ID,
        release: process.env.PRODUCT_RELEASE,
        deployment: deployment.value,
      };
    });
  }
  @Post('open') async open(@Req() req: Request, @Body() body: OpenDeploymentBody) {
    this.authorize(req);
    return this.context.run(
      body.tenantId,
      undefined,
      async (m) => {
        const [owned] = await m.query(
          'SELECT user_id FROM managed_tenants WHERE tenant_id=$1 AND manager_id=$2',
          [body.tenantId, body.managerId],
        );
        if (!owned) throw new UnauthorizedException('You do not manage this tenant');
        return {
          token: await this.auth.issue(m, body.tenantId, owned.user_id, 'session'),
          navigation: '',
        };
      },
      'manager:' + body.managerId,
    );
  }
}
