import { configurationMetadata, withConnectorMetadata } from './connectors/connector-metadata';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { In } from 'typeorm';
import { entitlementAcceptsAccount, objectTypes } from '../../contracts/application-object-types';
import { defaultAccountType } from '../../contracts/provisioning-policies';
import { lockGovernance } from '../../platform/database/governance-lock';
import { validateOwner } from '../../platform/database/ownership-validation';
import { checkVersion } from '../../platform/database/record-validation';
import {
  pageLimit,
  pageOffset,
  validOffset,
  validSearch,
} from '../../platform/validation/pagination';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { queueApplicationReconciliation } from '../provisioning/queue-application-reconciliation';
import { AggregationTasks } from '../tasks/aggregation-tasks.service';
import { Workgroup } from '../workgroups/workgroup.entities';
import { Account, AccountAuthorization } from './account.entities';
import { Application } from './application.entity';
import { ApplicationBody, EntitlementOwnerBody, ImportBody } from './applications.dto';
import { Applications } from './applications.service';
import { Authorization } from './entitlement.entities';

@Controller('applications')
@UseGuards(AuthGuard, TenantAdminGuard)
export class ApplicationsController {
  constructor(
    private readonly applications: Applications,
    private readonly aggregationTasks: AggregationTasks,
  ) {}
  @Get() list(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('offset') rawOffset?: string,
    @Query('search') search = '',
    @Query('id') id?: string,
    @Query('limit') rawLimit?: string,
  ) {
    const offset = pageOffset(rawOffset);
    const limit = pageLimit(rawLimit, 24);
    if (
      !validSearch(search) ||
      (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    )
      throw new BadRequestException('Invalid application search');
    return this.applications.run(tenant, req.userId!, async (m) => {
      const query = m
        .createQueryBuilder(Application, 'app')
        .where('app.tenantId=:tenant', { tenant });
      if (id) query.andWhere('app.id=:id', { id });
      if (search.trim())
        query.andWhere(
          "(app.name ILIKE :search ESCAPE '!' OR app.description ILIKE :search ESCAPE '!' OR app.connectorType ILIKE :search ESCAPE '!')",
          { search: `%${search.trim().replace(/[!%_]/g, '!$&')}%` },
        );
      query.orderBy('app.name', 'ASC').addOrderBy('app.id', 'ASC');
      query.skip(offset).take(limit);
      const [items, total] = await query.getManyAndCount();
      return { items, total, offset, limit };
    });
  }
  @Get(':id') detail(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.applications.run(tenant, req.userId!, async (m) => {
      const application = await m.findOneBy(Application, { tenantId: tenant, id });
      if (!application) throw new NotFoundException('Application not found');
      return withConnectorMetadata(tenant, application);
    });
  }
  @Get(':id/federation') federation(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.applications.run(tenant, req.userId!, async (m) => {
      const application = await this.applications.find(m, tenant, id);
      const setup = configurationMetadata(tenant, application).federation;
      if (!setup) throw new BadRequestException('This connector does not provide federation setup');
      return setup;
    });
  }
  @Get('entitlements') entitlements(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('offset') rawOffset?: string,
    @Query('applicationId') applicationId?: string,
    @Query('search') search = '',
    @Query('id') id?: string,
    @Query('limit') rawLimit?: string,
  ) {
    const offset = pageOffset(rawOffset);
    const limit = pageLimit(rawLimit, 25);
    if (search.length > 200) throw new BadRequestException('Search is too long');
    for (const value of [applicationId, id])
      if (value && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))
        throw new BadRequestException('Invalid directory filter');
    return this.applications.run(tenant, req.userId!, async (m) => {
      const query = m
        .createQueryBuilder(Authorization, 'authorization')
        .where('authorization.tenantId = :tenant', { tenant });
      if (applicationId)
        query.andWhere('authorization.applicationId = :applicationId', { applicationId });
      if (id) query.andWhere('authorization.id = :id', { id });
      if (search.trim())
        query.andWhere(
          "(authorization.name ILIKE :search ESCAPE '!' OR authorization.externalId ILIKE :search ESCAPE '!')",
          { search: `%${search.trim().replace(/[!%_]/g, '!$&')}%` },
        );
      query.orderBy('authorization.name', 'ASC').addOrderBy('authorization.id', 'ASC');
      query.skip(offset).take(limit);
      const [authorizations, total] = await query.getManyAndCount();
      const applicationIds = [...new Set(authorizations.map((item) => item.applicationId))];
      const applications = applicationIds.length
        ? await m.findBy(Application, { tenantId: tenant, id: In(applicationIds) })
        : [];
      const counts: { authorizationId: string; count: string }[] = authorizations.length
        ? await m.query(
            'SELECT authorization_id AS "authorizationId", count(*) AS count FROM account_authorizations WHERE tenant_id=$1 AND authorization_id = ANY($2::uuid[]) GROUP BY authorization_id',
            [tenant, authorizations.map((item) => item.id)],
          )
        : [];
      const memberCounts = new Map(counts.map((row) => [row.authorizationId, Number(row.count)]));
      const applicationsById = new Map(
        applications.map((application) => [application.id, application]),
      );
      const ownerGroupIds = [
        ...new Set(
          authorizations.map((item) => item.ownerWorkgroupId).filter((id): id is string => !!id),
        ),
      ];
      const ownerGroups = ownerGroupIds.length
        ? await m.find(Workgroup, {
            where: { tenantId: tenant, id: In(ownerGroupIds) },
            select: { id: true, name: true },
          })
        : [];
      const ownerGroupById = new Map(ownerGroups.map((group) => [group.id, group]));
      const items = authorizations.map((authorization) => ({
        ...authorization,
        ownerWorkgroup: authorization.ownerWorkgroupId
          ? (ownerGroupById.get(authorization.ownerWorkgroupId) ?? null)
          : null,
        application: applicationsById.get(authorization.applicationId) ?? null,
        memberCount: memberCounts.get(authorization.id) ?? 0,
      }));
      return { items, total, offset, limit };
    });
  }
  @Get('entitlements/:id/members') entitlementMembers(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('search') search = '',
    @Query('offset') rawOffset = '0',
  ) {
    const offset = pageOffset(rawOffset);
    if (!validSearch(search)) throw new BadRequestException('Invalid search text');
    return this.applications.run(tenant, req.userId!, async (m) => {
      if (!(await m.existsBy(Authorization, { tenantId: tenant, id })))
        throw new NotFoundException('Entitlement not found');
      const query = m
        .createQueryBuilder(Account, 'account')
        .select([
          'account.id',
          'account.username',
          'account.kind',
          'account.accountType',
          'account.status',
          'account.externalId',
        ])
        .innerJoin(
          AccountAuthorization,
          'membership',
          'membership.tenant_id = account.tenant_id AND membership.account_id = account.id',
        )
        .where('account.tenant_id = :tenant AND membership.authorization_id = :id', { tenant, id });
      const term = search.trim().replace(/[!%_]/g, '!$&');
      if (term)
        query.andWhere(
          "(account.username ILIKE :search ESCAPE '!' OR account.external_id ILIKE :search ESCAPE '!')",
          { search: `%${term}%` },
        );
      const [items, total] = await query
        .orderBy('account.username', 'ASC')
        .addOrderBy('account.id', 'ASC')
        .skip(offset)
        .take(50)
        .getManyAndCount();
      return { items, total, offset, limit: 50 };
    });
  }
  @Put('entitlements/:id') updateEntitlement(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: EntitlementOwnerBody,
  ) {
    return this.applications.run(tenant, req.userId!, async (m) => {
      await lockGovernance(m, tenant);
      const item = await m.findOneBy(Authorization, { tenantId: tenant, id });
      if (!item) throw new NotFoundException('Entitlement not found');
      checkVersion(item, body.version, 'Entitlement');
      await validateOwner(m, tenant, body, 'Entitlement');
      const previousAccountType = item.provisioningAccountType;
      if (body.provisioningAccountType !== undefined) {
        const app = await m.findOneByOrFail(Application, {
          tenantId: tenant,
          id: item.applicationId,
        });
        if (
          body.provisioningAccountType !== null &&
          !objectTypes(app.connectorConfig).accounts.some(
            (type) => type.key === body.provisioningAccountType,
          )
        )
          throw new BadRequestException('Choose a configured provisioning account type');
        if (
          !entitlementAcceptsAccount(
            app.connectorConfig,
            item.kind,
            body.provisioningAccountType ?? defaultAccountType(app.provisioningPolicy),
          )
        )
          throw new BadRequestException(
            'This entitlement cannot be assigned to the selected account type',
          );
        item.provisioningAccountType = body.provisioningAccountType;
      }
      item.ownerIdentityId =
        body.ownerIdentityId === undefined && body.ownerWorkgroupId === undefined
          ? item.ownerIdentityId
          : (body.ownerIdentityId ?? null);
      item.ownerWorkgroupId =
        body.ownerIdentityId === undefined && body.ownerWorkgroupId === undefined
          ? item.ownerWorkgroupId
          : (body.ownerWorkgroupId ?? null);
      const saved = await m.save(Authorization, item);
      if (previousAccountType !== saved.provisioningAccountType)
        await queueApplicationReconciliation(
          m,
          tenant,
          item.applicationId,
          {
            type: 'manual',
            sourceId: item.id,
            sourceVersion: saved.version,
            reason: 'Entitlement provisioning account type changed',
          },
          item.id,
        );
      return saved;
    });
  }
  @Get('authorization-applications') authorizationApplications(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
  ) {
    return this.applications.run(tenant, req.userId!, (m) =>
      m.find(Application, {
        where: { tenantId: tenant, status: 'active' },
        select: { id: true, name: true },
        order: { name: 'ASC' },
      }),
    );
  }
  @Get('entitlement-options') entitlementOptions(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('search') search = '',
    @Query('applicationId') applicationId?: string,
    @Query('offset') rawOffset = '0',
  ) {
    const offset = pageOffset(rawOffset);
    if (typeof search !== 'string') throw new BadRequestException('Invalid search text');
    if (
      applicationId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(applicationId)
    )
      throw new BadRequestException('Invalid application ID');
    const rawTerm = search.trim().slice(0, 200).toLowerCase();
    const term = rawTerm.replace(/[!%_]/g, '!$&');
    return this.applications.run(tenant, req.userId!, async (m) => {
      const query = m
        .createQueryBuilder(Authorization, 'authorization')
        .select([
          'authorization.id',
          'authorization.name',
          'authorization.kind',
          'authorization.applicationId',
        ])
        .where('authorization.tenant_id = :tenant', { tenant })
        .andWhere("authorization.status = 'active'");
      if (term.length >= 3)
        query.andWhere("authorization.name ILIKE :search ESCAPE '!'", { search: `%${term}%` });
      else if (term)
        query.andWhere("lower(authorization.name) LIKE :search ESCAPE '!'", { search: `${term}%` });
      if (applicationId)
        query.andWhere('authorization.application_id = :applicationId', { applicationId });
      const [items, total] = await query
        .orderBy('lower(authorization.name)', 'ASC')
        .addOrderBy('authorization.id', 'ASC')
        .skip(offset)
        .take(50)
        .getManyAndCount();
      const appIds = [...new Set(items.map((item) => item.applicationId))];
      const apps = new Map(
        (appIds.length
          ? await m.find(Application, {
              where: { tenantId: tenant, id: In(appIds) },
              select: { id: true, name: true },
            })
          : []
        ).map((app) => [app.id, app]),
      );
      return {
        items: items.map((item) => ({
          id: item.id,
          name: item.name,
          kind: item.kind,
          application: {
            id: item.applicationId,
            name: apps.get(item.applicationId)?.name ?? 'Unknown application',
          },
        })),
        total,
        offset,
        limit: 50,
      };
    });
  }
  @Post() async create(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: ApplicationBody,
  ) {
    return withConnectorMetadata(tenant, await this.applications.save(tenant, req.userId!, body));
  }
  @Put(':id') async update(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApplicationBody,
  ) {
    return withConnectorMetadata(
      tenant,
      await this.applications.save(tenant, req.userId!, body, id),
    );
  }
  @Post(':id/preview-accounts') previewAccounts(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ImportBody,
  ) {
    return this.applications.previewAccounts(tenant, req.userId!, id, body.csv);
  }
  @Post(':id/test-connection') testConnection(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ImportBody,
  ) {
    return this.applications.testConnection(tenant, req.userId!, id, body.csv);
  }
  @Post(':id/detect-schema') detectSchema(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ImportBody,
  ) {
    return this.applications.detectSchema(tenant, req.userId!, id, body.csv);
  }
  @Post(':id/aggregate') aggregate(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ImportBody,
  ) {
    return this.aggregationTasks.queue(tenant, req.userId!, id, body.csv);
  }
  @Get(':id/export') exportInventory(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('kind') kind = 'accounts',
    @Query('after') after?: string,
  ) {
    return this.applications.exportInventory(tenant, req.userId!, id, kind, after);
  }
  @Get(':id/inventory') inventory(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('offset') rawOffset = '0',
    @Query('accountType') accountType?: string,
    @Query('entitlementType') entitlementType?: string,
    @Query('summary') summary = '',
  ) {
    const offset = Number(rawOffset);
    if (!validOffset(offset)) throw new BadRequestException('Invalid offset');
    if (
      [accountType, entitlementType].some(
        (t) => t !== undefined && !/^[a-z][a-z0-9_-]{0,63}$/.test(t),
      )
    )
      throw new BadRequestException('Invalid object type');
    return this.applications.run(tenant, req.userId!, async (m) => {
      await this.applications.find(m, tenant, id);
      if (summary === 'true') {
        const [accountCount, authorizationCount, runs] = await Promise.all([
          m.count(Account, { where: { tenantId: tenant, applicationId: id } }),
          m.count(Authorization, { where: { tenantId: tenant, applicationId: id } }),
          m.query(
            'SELECT * FROM aggregation_runs WHERE tenant_id=$1 AND application_id=$2 ORDER BY created_at DESC LIMIT 20',
            [tenant, id],
          ),
        ]);
        return { accountCount, authorizationCount, runs };
      }
      const [accounts, accountCount] = await m.findAndCount(Account, {
        where: { tenantId: tenant, applicationId: id, ...(accountType ? { accountType } : {}) },
        order: { externalId: 'ASC' },
        take: 100,
        skip: offset,
      });
      const [authorizations, authorizationCount] = await m.findAndCount(Authorization, {
        where: {
          tenantId: tenant,
          applicationId: id,
          ...(entitlementType ? { kind: entitlementType } : {}),
        },
        order: { externalId: 'ASC' },
        take: 100,
        skip: offset,
      });
      const memberships = accounts.length
        ? await m.findBy(AccountAuthorization, {
            tenantId: tenant,
            applicationId: id,
            accountId: In(accounts.map((account) => account.id)),
          })
        : [];
      const membershipEntitlements = memberships.length
        ? await m.findBy(Authorization, {
            tenantId: tenant,
            applicationId: id,
            id: In([...new Set(memberships.map((membership) => membership.authorizationId))]),
          })
        : [];
      const entitlementsById = new Map(
        membershipEntitlements.map((entitlement) => [entitlement.id, entitlement]),
      );
      const accountEntitlements = memberships.map((membership) => ({
        accountId: membership.accountId,
        authorizationId: membership.authorizationId,
        name: entitlementsById.get(membership.authorizationId)!.name,
      }));
      const runs = await m.query(
        'SELECT * FROM aggregation_runs WHERE tenant_id=$1 AND application_id=$2 ORDER BY created_at DESC LIMIT 20',
        [tenant, id],
      );
      return {
        accounts,
        accountCount,
        authorizations,
        authorizationCount,
        accountEntitlements,
        runs,
      };
    });
  }
}
