import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsString, Length } from 'class-validator';
import { TenantContext } from '../../platform/database/tenant-context';
import { Tenant } from '../../platform/database/tenant.entity';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import type { CredentialProvider } from '../../platform/security/credential-provider';
class LinkBody {
  @IsString() @Length(1, 120) name!: string;
}
/** Return aliases only: never expose runtime credentials or provider payloads. */
export function providerCatalog(tenant: string) {
  let values: Record<string, CredentialProvider>;
  try {
    values = JSON.parse(process.env.CREDENTIAL_PROVIDERS ?? '{}');
  } catch {
    throw new BadRequestException('Credential provider deployment configuration is invalid');
  }
  return Object.entries(values)
    .filter(([, p]) => p?.tenantId === tenant)
    .map(([id, p]) => ({
      id,
      type: p.type,
      location: p.vaultUrl ?? p.region ?? 'Google Cloud',
      secrets: Object.keys(p.secrets ?? {}).sort(),
    }));
}
@Controller('credential-providers')
@UseGuards(AuthGuard, TenantAdminGuard)
export class CredentialProvidersController {
  constructor(private readonly context: TenantContext) {}
  @Get() list(@TenantId() tenant: string) {
    return this.context.run(tenant, undefined, async (m) => {
      const row = await m.findOneByOrFail(Tenant, { id: tenant });
      return {
        items: providerCatalog(tenant).map((p) => ({
          ...p,
          name: row.credentialProviderLinks?.[p.id] ?? p.id,
          linked:
            row.credentialProviderLinks == null || Object.hasOwn(row.credentialProviderLinks, p.id),
        })),
      };
    });
  }
  @Put(':id') link(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: LinkBody,
  ) {
    if (!body.name.trim()) throw new BadRequestException('Name is required');
    return this.change(tenant, req.userId, id, body.name.trim());
  }
  @Delete(':id') remove(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id') id: string,
  ) {
    return this.change(tenant, req.userId, id);
  }
  private change(tenant: string, actor: string, id: string, name?: string) {
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        const row = await m.findOneOrFail(Tenant, {
          where: { id: tenant },
          lock: { mode: 'pessimistic_write' },
        });
        const catalog = providerCatalog(tenant);
        if (name && !catalog.some((p) => p.id === id))
          throw new BadRequestException(
            'Provider must be approved for this tenant by the deployment operator',
          );
        const links = {
          ...(row.credentialProviderLinks ?? Object.fromEntries(catalog.map((p) => [p.id, p.id]))),
        };
        if (name)
          Object.defineProperty(links, id, {
            value: name,
            enumerable: true,
            configurable: true,
            writable: true,
          });
        else delete links[id];
        await m.update(Tenant, { id: tenant }, { credentialProviderLinks: links });
        return { ok: true };
      },
      actor,
    );
  }
}
