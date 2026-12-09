import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { TenantContext } from '../../platform/database/tenant-context';
import { callbackUrl } from '../../platform/security/oidc-security';
import { AuthRequest, TenantId } from './auth.context';
import { AuthGuard } from './auth.guard';
import { ProviderBody } from './identity-providers.dto';
import { IdentityProviders } from './identity-providers.service';
import { Provider } from './identity-providers.types';
import { TenantAdminGuard } from './tenant-admin.guard';

@Controller('identity-providers')
@UseGuards(AuthGuard, TenantAdminGuard)
export class IdentityProvidersController {
  constructor(
    private readonly providers: IdentityProviders,
    private readonly context: TenantContext,
  ) {}
  @Get()
  list(@TenantId() tenant: string) {
    return this.context.run(tenant, randomUUID(), async (manager) => ({
      callbackUrl: callbackUrl(tenant),
      providers: (
        await manager.query(
          'SELECT * FROM identity_providers WHERE tenant_id=$1 ORDER BY name,id',
          [tenant],
        )
      ).map((row: Provider) => this.providers.publicView(row)),
    }));
  }
  @Post()
  create(@TenantId() tenant: string, @Req() req: AuthRequest, @Body() body: ProviderBody) {
    return this.providers.save(tenant, req.userId, body);
  }
  @Put(':id')
  update(
    @TenantId() tenant: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: AuthRequest,
    @Body() body: ProviderBody,
  ) {
    return this.providers.save(tenant, req.userId, body, id);
  }
  @Delete(':id')
  remove(
    @TenantId() tenant: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: AuthRequest,
  ) {
    return this.context.run(
      tenant,
      randomUUID(),
      async (manager) => {
        const result = await manager.query(
          'DELETE FROM identity_providers WHERE tenant_id=$1 AND id=$2',
          [tenant, id],
        );
        if (!result[1]) throw new NotFoundException('Identity provider not found');
        return { ok: true };
      },
      req.userId,
    );
  }
}
