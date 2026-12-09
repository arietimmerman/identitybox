import { validOffset } from '../../platform/validation/pagination';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import {
  AttributeSyncBody,
  AttributeSyncPreviewBody,
  ApplyBody,
  DefinitionBody,
  RefreshPlanBody,
  RulesBody,
  SourcesBody,
  TestSourceBody,
  TypeBody,
  UpdateDefinitionBody,
  VersionBody,
} from './identity-configuration.dto';
import {
  IdentityAttributeDefinition,
  IdentityAttributeMapping,
  IdentityType,
} from './identity-configuration.entities';
import { IdentityConfiguration } from './identity-configuration.service';
import { IdentityRefreshTask } from './identity-refresh-task.entity';
import { Identity } from './identity.entity';

@Controller('identity-configuration/types')
@UseGuards(AuthGuard, TenantAdminGuard)
export class IdentityConfigurationController {
  constructor(private readonly configuration: IdentityConfiguration) {}
  @Get() list(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.configuration.run(tenant, req.userId, (m) =>
      m.find(IdentityType, { where: { tenantId: tenant }, order: { displayName: 'ASC' } }),
    );
  }
  @Post() create(@TenantId() tenant: string, @Req() req: AuthRequest, @Body() body: TypeBody) {
    return this.configuration.saveType(tenant, req.userId, body);
  }
  @Put(':type') update(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Body() body: TypeBody,
  ) {
    return this.configuration.saveType(tenant, req.userId, body, key);
  }
  @Get(':type/attributes') definitions(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
  ) {
    return this.configuration.run(tenant, req.userId, async (m) => {
      await this.configuration.type(m, tenant, key);
      return m.find(IdentityAttributeDefinition, {
        where: { tenantId: tenant, identityType: key },
        order: { displayName: 'ASC' },
      });
    });
  }
  @Get(':type/attribute-flows') attributeFlows(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
  ) {
    return this.configuration.attributeFlows(tenant, req.userId, key);
  }
  @Get(':type/applications/:appId/attribute-sync') attributeSync(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('appId', ParseUUIDPipe) appId: string,
  ) {
    return this.configuration.syncConfiguration(tenant, req.userId, key, appId);
  }
  @Put(':type/applications/:appId/attribute-sync') saveAttributeSync(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('appId', ParseUUIDPipe) appId: string,
    @Body() body: AttributeSyncBody,
  ) {
    return this.configuration.saveSyncConfiguration(tenant, req.userId, key, appId, body);
  }
  @Post(':type/applications/:appId/attribute-sync/preview') previewAttributeSync(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('appId', ParseUUIDPipe) appId: string,
    @Body() body: AttributeSyncPreviewBody,
  ) {
    return this.configuration.previewSyncTarget(tenant, req.userId, key, appId, body);
  }
  @Get(':type/refresh-plan') refreshPlan(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
  ) {
    return this.configuration.run(tenant, req.userId, async (m) => {
      await this.configuration.type(m, tenant, key);
      return this.configuration.refreshPlan(m, tenant, key);
    });
  }
  @Put(':type/refresh-plan') saveRefreshPlan(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Body() body: RefreshPlanBody,
  ) {
    return this.configuration.saveRefreshPlan(tenant, req.userId, key, body);
  }
  @Post(':type/refresh-tasks') createRefreshTask(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
  ) {
    return this.configuration.createRefreshTask(tenant, req.userId, key);
  }
  @Get(':type/refresh-tasks') refreshTasks(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
  ) {
    return this.configuration.run(tenant, req.userId, async (m) => {
      await this.configuration.type(m, tenant, key);
      return m.find(IdentityRefreshTask, {
        where: { tenantId: tenant, identityType: key },
        order: { createdAt: 'DESC' },
        take: 20,
      });
    });
  }
  @Post(':type/refresh-tasks/:id/run') runRefreshTask(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.configuration.runRefreshTask(tenant, req.userId, key, id);
  }
  @Post(':type/attributes') addDefinition(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Body() body: DefinitionBody,
  ) {
    return this.configuration.addDefinition(tenant, req.userId, key, body);
  }
  @Put(':type/attributes/:id') updateDefinition(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateDefinitionBody,
  ) {
    return this.configuration.updateDefinition(tenant, req.userId, key, id, body);
  }
  @Delete(':type/attributes/:id') removeDefinition(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VersionBody,
  ) {
    return this.configuration.removeDefinition(tenant, req.userId, key, id, body.version);
  }
  @Get(':type/attributes/:id/sources') sources(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.configuration.run(tenant, req.userId, async (m) => {
      await this.configuration.type(m, tenant, key);
      return this.configuration.attributeSources(m, tenant, key, id);
    });
  }
  @Post(':type/attributes/:id/preview') previewIdentityAttribute(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApplyBody,
  ) {
    return this.configuration.previewIdentityAttribute(
      tenant,
      req.userId,
      key,
      id,
      body.identityId,
    );
  }
  @Put(':type/attributes/:id/sources') saveSources(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SourcesBody,
  ) {
    return this.configuration.saveSources(tenant, req.userId, key, id, body);
  }
  @Post(':type/attributes/:id/test') testSource(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: TestSourceBody,
  ) {
    return this.configuration.testSource(tenant, req.userId, key, id, body);
  }
  @Get(':type/identities') identities(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Query('offset') rawOffset = '0',
  ) {
    const offset = Number(rawOffset);
    if (!validOffset(offset)) throw new BadRequestException('Invalid offset');
    return this.configuration.run(tenant, req.userId, async (m) => {
      await this.configuration.type(m, tenant, key);
      const [items, total] = await m.findAndCount(Identity, {
        where: { tenantId: tenant, kind: key, status: 'active' },
        order: { displayName: 'ASC', id: 'ASC' },
        skip: offset,
        take: 100,
      });
      return { items, total };
    });
  }
  @Get(':type/applications/:appId/mapping') mapping(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('appId', ParseUUIDPipe) appId: string,
  ) {
    return this.configuration.run(tenant, req.userId, async (m) => {
      await this.configuration.type(m, tenant, key);
      await this.configuration.application(m, tenant, appId);
      return (
        (await m.findOneBy(IdentityAttributeMapping, {
          tenantId: tenant,
          identityType: key,
          applicationId: appId,
        })) ?? { rules: [], version: 0 }
      );
    });
  }
  @Put(':type/applications/:appId/mapping') saveMapping(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('appId', ParseUUIDPipe) appId: string,
    @Body() body: RulesBody,
  ) {
    return this.configuration.saveMapping(tenant, req.userId, key, appId, body);
  }
  @Post(':type/attributes/:id/applications/:appId/accounts/:accountId/preview') previewAttribute(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('appId', ParseUUIDPipe) appId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    return this.configuration.evaluate(tenant, req.userId, key, appId, accountId, undefined, id);
  }
  @Post(':type/attributes/:id/applications/:appId/accounts/:accountId/apply') applyAttribute(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('appId', ParseUUIDPipe) appId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: ApplyBody,
  ) {
    return this.configuration.evaluate(
      tenant,
      req.userId,
      key,
      appId,
      accountId,
      body.identityId,
      id,
    );
  }
  @Post(':type/applications/:appId/accounts/:accountId/preview') preview(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('appId', ParseUUIDPipe) appId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    return this.configuration.evaluate(tenant, req.userId, key, appId, accountId);
  }
  @Post(':type/applications/:appId/accounts/:accountId/apply') apply(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('type') key: string,
    @Param('appId', ParseUUIDPipe) appId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: ApplyBody,
  ) {
    return this.configuration.evaluate(tenant, req.userId, key, appId, accountId, body.identityId);
  }
}
