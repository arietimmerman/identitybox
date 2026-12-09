import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsString, IsUUID, Length } from 'class-validator';
import { EntityManager } from 'typeorm';
import { personalWorkScope } from '../../platform/security/work-scope';
import { Account } from '../applications/account.entities';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import { ProvisioningOperation } from './provisioning-operation.entity';
import { Provisioning } from './provisioning.service';
import {
  fulfillmentApplications,
  fulfillmentDetail,
  fulfillmentEntitlements,
  fulfillmentPage,
  fulfillmentQueue,
} from './fulfillment-queries';

export class AttestationBody {
  @IsString() @Length(1, 2000) comment!: string;
}

export class AccountBody {
  @IsUUID() accountId!: string;
}

@Controller('fulfillment')
@UseGuards(AuthGuard)
export class FulfillmentController {
  constructor(private readonly service: Provisioning) {}
  private async permitted(
    m: EntityManager,
    tenant: string,
    actor: string,
    operation: ProvisioningOperation,
  ) {
    const [allowed] = await m.query(
      `SELECT 1 FROM users u WHERE u.tenant_id=$1 AND u.id=$2 AND (platform_is_admin(u.tenant_id,u.id) OR EXISTS (
      SELECT 1 FROM identities i WHERE i.tenant_id=u.tenant_id AND i.id=u.identity_id AND i.status='active'
      AND (i.id=$3 OR EXISTS(SELECT 1 FROM workgroup_members w WHERE w.tenant_id=i.tenant_id AND w.identity_id=i.id AND w.workgroup_id=$4))))`,
      [tenant, actor, operation.ownerIdentityId, operation.ownerWorkgroupId],
    );
    if (!allowed) throw new ForbiddenException('This fulfillment task is not assigned to you');
  }
  @Get('queue')
  queue(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query() query: Record<string, string>,
  ) {
    return this.service.run(tenant, req.userId!, (m) =>
      fulfillmentQueue(m, tenant, req.userId!, query),
    );
  }
  @Get('applications')
  applications(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query() query: Record<string, string>,
  ) {
    return this.service.run(tenant, req.userId!, (m) =>
      fulfillmentApplications(m, tenant, req.userId!, query),
    );
  }
  @Get(':id')
  detail(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('scope') scope?: string,
  ) {
    return this.service.run(tenant, req.userId!, (m) =>
      fulfillmentDetail(m, tenant, req.userId!, id, scope),
    );
  }
  @Get(':id/entitlements')
  entitlements(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: Record<string, string>,
  ) {
    return this.service.run(tenant, req.userId!, (m) =>
      fulfillmentEntitlements(m, tenant, req.userId!, id, query),
    );
  }
  @Get(':id/accounts')
  @UseGuards(TenantAdminGuard)
  accounts(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: Record<string, string>,
  ) {
    const { search, offset, limit } = fulfillmentPage(query.search, query.offset);
    return this.service.run(tenant, req.userId!, async (m) => {
      const op = await fulfillmentDetail(m, tenant, req.userId!, id, query.scope);
      const where = `FROM accounts WHERE tenant_id=$1 AND application_id=$2 AND identity_id=$3
        AND ($4::text IS NULL OR account_type=$4) AND username ILIKE $5 ESCAPE '!'`;
      const args = [
        tenant,
        op.application_id,
        op.identity_id,
        op.account_type,
        `%${search.replace(/[!%_]/g, '!$&')}%`,
      ];
      const [count] = await m.query(`SELECT count(*)::int AS total ${where}`, args);
      const items = await m.query(
        `SELECT id,username ${where} ORDER BY username,id LIMIT 25 OFFSET $6`,
        [...args, offset],
      );
      return { items, total: count.total, offset, limit };
    });
  }
  @Get()
  list(@TenantId() tenant: string, @Req() req: AuthRequest, @Query('scope') scope?: string) {
    const personalOnly = personalWorkScope(scope);
    return this.service.run(tenant, req.userId!, async (m) => {
      const rows = await m.query(
        `SELECT p.*,a.name AS application_name,i.display_name AS identity_name
        FROM provisioning_operations p JOIN applications a ON a.tenant_id=p.tenant_id AND a.id=p.application_id
        LEFT JOIN identities i ON i.tenant_id=p.tenant_id AND i.id=p.identity_id
        JOIN users u ON u.tenant_id=p.tenant_id AND u.id=$2
        WHERE p.tenant_id=$1 AND (p.request_item_id IS NOT NULL OR p.certification_item_id IS NOT NULL) AND ((platform_is_admin(u.tenant_id,u.id) AND NOT $3::boolean) OR EXISTS(
          SELECT 1 FROM identities me WHERE me.tenant_id=u.tenant_id AND me.id=u.identity_id AND me.status='active'
          AND (me.id=p.owner_identity_id OR EXISTS(SELECT 1 FROM workgroup_members w WHERE w.tenant_id=me.tenant_id AND w.identity_id=me.id AND w.workgroup_id=p.owner_workgroup_id))))
        ORDER BY p.created_at DESC LIMIT 100`,
        [tenant, req.userId, personalOnly],
      );
      for (const row of rows) {
        row.accounts = await m.find(Account, {
          where: {
            tenantId: tenant,
            applicationId: row.application_id,
            identityId: row.identity_id,
            ...(typeof row.payload.accountType === 'string'
              ? { accountType: row.payload.accountType }
              : {}),
          },
          select: { id: true, username: true },
        });
        row.entitlements = await m.query(
          'SELECT id,name FROM authorizations WHERE tenant_id=$1 AND id=ANY($2::uuid[])',
          [tenant, row.payload.authorizationIds ?? []],
        );
      }
      return rows;
    });
  }
  @Post(':id/attest')
  attest(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AttestationBody,
  ) {
    return this.service.run(tenant, req.userId!, async (m) => {
      const op = await m.findOneOrFail(ProvisioningOperation, {
        where: { tenantId: tenant, id },
        lock: { mode: 'pessimistic_write' },
      });
      await this.permitted(m, tenant, req.userId!, op);
      if ((!op.requestItemId && !op.certificationItemId) || op.fulfillment !== 'manual')
        throw new ConflictException('Only manual tasks can be attested');
      if (!body.comment.trim()) throw new BadRequestException('Describe the completed change');
      if (!op.accountId)
        throw new BadRequestException(
          'An administrator must correlate and select an account first',
        );
      op.attestedAt = new Date();
      op.attestedBy = req.userId!;
      op.attestation = body.comment.trim();
      op.fulfillment = 'awaiting_verification';
      op.finishedAt = new Date();
      op.nextAttemptAt = new Date();
      return m.save(op);
    });
  }
  @Post(':id/account')
  @UseGuards(TenantAdminGuard)
  selectAccount(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AccountBody,
  ) {
    return this.service.run(tenant, req.userId!, async (m) => {
      const op = await m.findOneOrFail(ProvisioningOperation, {
        where: { tenantId: tenant, id },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        (!op.requestItemId && !op.certificationItemId) ||
        !['needs_account', 'manual', 'failed'].includes(op.fulfillment)
      )
        throw new ConflictException('Account selection is not available for this operation');
      if (
        !(await m.existsBy(Account, {
          tenantId: tenant,
          id: body.accountId,
          applicationId: op.applicationId,
          identityId: op.identityId!,
          ...(typeof op.payload.accountType === 'string'
            ? { accountType: op.payload.accountType }
            : {}),
        }))
      )
        throw new BadRequestException(
          'Account must match the operation identity, application and account type',
        );
      op.accountId = body.accountId;
      op.status = 'queued';
      op.fulfillment = 'pending';
      op.attempts = 0;
      op.nextAttemptAt = new Date();
      op.error = null;
      return m.save(op);
    });
  }
  @Post(':id/retry')
  @UseGuards(TenantAdminGuard)
  async retry(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const op = await this.service.run(tenant, req.userId!, (m) =>
      m.findOneByOrFail(ProvisioningOperation, { tenantId: tenant, id }),
    );
    return this.service.retry(tenant, req.userId!, id, op.applicationId);
  }
  @Post(':id/verify')
  verify(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.run(tenant, req.userId!, async (m) => {
      const op = await m.findOneOrFail(ProvisioningOperation, {
        where: { tenantId: tenant, id },
        lock: { mode: 'pessimistic_write' },
      });
      await this.permitted(m, tenant, req.userId!, op);
      if (op.fulfillment !== 'awaiting_verification')
        throw new ConflictException('Operation is not awaiting verification');
      op.nextAttemptAt = new Date();
      return m.save(op);
    });
  }
}
