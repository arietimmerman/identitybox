import { simulateWorkflow } from './workflow-forms';
import { validSteps } from './access-requests.policy';
import { AccessRequestConfiguration } from './access-request-configuration.service';
import {
  BadRequestException,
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
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import {
  AccessApproval,
  AccessNotification,
  AccessRequest,
  AccessRequestItem,
  AccessWorkflow,
} from './access-request.entities';
import {
  FormSubmissionBody,
  WorkflowTestBody,
  BindingsBody,
  DecisionBody,
  PolicyBody,
  SubmitRequestBody,
  WorkflowBody,
} from './access-requests.dto';
import { AccessRequests } from './access-requests.service';

@Controller('access-requests')
@UseGuards(AuthGuard)
export class AccessRequestsController {
  constructor(private readonly service: AccessRequests) {}
  @Get('removable/:identityId') removable(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('identityId', ParseUUIDPipe) id: string,
  ) {
    return this.service.removalCatalog(tenant, req.userId!, id);
  }
  @Get('catalog') catalog(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('includeItems') includeItems = 'true',
  ) {
    if (!['true', 'false'].includes(includeItems))
      throw new BadRequestException('Invalid catalog context option');
    return this.service.run(tenant, req.userId, async (m) => {
      const self = await this.service.requester(m, tenant, req.userId);
      const policy = await this.service.policy(m, tenant);
      return {
        items: includeItems === 'true' ? await this.service.catalog(m, tenant) : [],
        allowSelf: policy.allowSelf,
        canRequestForOthers: policy.delegation.length > 0,
        requester: { id: self.id, displayName: self.displayName, email: self.email },
      };
    });
  }
  @Get('catalog-page') catalogPage(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('search') search = '',
    @Query('type') type = 'all',
    @Query('application') application = '',
    @Query('offset') offset = '0',
  ) {
    return this.service.catalogPage(tenant, req.userId!, search, type, application, Number(offset));
  }
  @Get('eligible-identities') identities(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('search') search = '',
    @Query('offset') rawOffset = '0',
  ) {
    return this.service.recipientOptions(tenant, req.userId!, search, Number(rawOffset));
  }
  @Get('eligible-identities/:id') identityOption(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.recipientOption(tenant, req.userId!, id);
  }
  @Post() submit(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: SubmitRequestBody,
  ) {
    return this.service.submit(tenant, req.userId, body);
  }
  @Get('form-tasks') formTasks(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('offset') rawOffset = '0',
  ) {
    const offset = Number(rawOffset);
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw new BadRequestException('Invalid offset');
    return this.service.run(tenant, req.userId, async (m) => {
      const self = await this.service.requester(m, tenant, req.userId);
      const rows: { id: string; requestId: string }[] = await m.query(
        `SELECT i.id,i.request_id AS "requestId"
        FROM access_request_items i JOIN access_requests r ON r.tenant_id=i.tenant_id AND r.id=i.request_id
        WHERE i.tenant_id=$1 AND r.requester_identity_id=$2 AND r.status='pending' AND i.status='pending'
          AND i.workflow_steps->i.current_step->>'type'='form'
        ORDER BY i.created_at,i.id LIMIT 21 OFFSET $3`,
        [tenant, self.id, offset],
      );
      return {
        hasMore: rows.length > 20,
        items: await Promise.all(
          rows.slice(0, 20).map(async (row) => {
            const request = await this.service.detail(m, tenant, row.requestId, self.id);
            return { ...request, items: request.items.filter((item) => item.id === row.id) };
          }),
        ),
      };
    });
  }
  @Get('mine') mine(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.service.run(tenant, req.userId, async (m) => {
      const self = await this.service.requester(m, tenant, req.userId);
      const requests = await m.find(AccessRequest, {
        where: { tenantId: tenant, requesterIdentityId: self.id },
        order: { createdAt: 'DESC' },
        take: 100,
      });
      return Promise.all(requests.map((r) => this.service.detail(m, tenant, r.id, self.id)));
    });
  }
  @Get('approvals') approvals(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.service.run(tenant, req.userId, async (m) => {
      const self = await this.service.requester(m, tenant, req.userId);
      const rows = await m.find(AccessApproval, {
        where: { tenantId: tenant, approverIdentityId: self.id, status: 'pending' },
        order: { createdAt: 'ASC' },
      });
      const result: any[] = [];
      for (const approval of rows) {
        const item = await m.findOneBy(AccessRequestItem, {
          tenantId: tenant,
          id: approval.itemId,
        });
        if (!item) continue;
        const request = await this.service.detail(m, tenant, item.requestId, self.id, true);
        const entry = request.items.find((candidate: { id: string }) => candidate.id === item.id);
        if (entry)
          result.push({
            ...request,
            requestId: request.id,
            id: approval.id,
            items: [
              {
                ...entry,
                approvals: entry.approvals.filter(
                  (candidate: { id: string }) => candidate.id === approval.id,
                ),
              },
            ],
          });
      }
      return result;
    });
  }
  @Get('approval-queue') approvalQueue(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('search') search = '',
    @Query('offset') offset = '0',
  ) {
    return this.service.approvalQueue(tenant, req.userId!, search, Number(offset));
  }
  @Get('approval-history') approvalHistory(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query('status') status = '',
    @Query('offset') offset = '0',
  ) {
    return this.service.approvalHistory(tenant, req.userId!, status, Number(offset));
  }
  @Get('approvals/:id/role') approvalRole(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('search') search = '',
    @Query('offset') offset = '0',
  ) {
    return this.service.approvalRole(tenant, req.userId!, id, search, Number(offset));
  }
  @Get('approvals/:id') approvalDetail(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.approvalDetail(tenant, req.userId, id);
  }
  @Get('notifications') notifications(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.service.run(tenant, req.userId, async (m) => {
      const self = await this.service.requester(m, tenant, req.userId);
      return m.find(AccessNotification, {
        where: { tenantId: tenant, identityId: self.id },
        order: { createdAt: 'DESC' },
        take: 100,
      });
    });
  }
  @Get(':id') detail(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.run(tenant, req.userId, async (m) =>
      this.service.detail(m, tenant, id, (await this.service.requester(m, tenant, req.userId)).id),
    );
  }
  @Post(':id/cancel') cancel(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.cancel(tenant, req.userId, id);
  }
  @Post('items/:id/form') submitForm(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: FormSubmissionBody,
  ) {
    return this.service.submitForm(tenant, req.userId, id, body.stepIndex, body.answers);
  }
  @Post('approvals/:id/decision') decision(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecisionBody,
  ) {
    return this.service.decide(tenant, req.userId, id, body);
  }
}

@Controller('access-request-admin')
@UseGuards(AuthGuard, TenantAdminGuard)
export class AccessRequestAdminController {
  constructor(
    private readonly service: AccessRequests,
    private readonly configuration: AccessRequestConfiguration,
  ) {}
  @Get('requests/:id') requestDetail(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    // Administrator inspection does not require a linked governed identity.
    return this.service.run(tenant, req.userId, (m) => this.service.inspection(m, tenant, id));
  }
  @Get('policy') policy(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.service.run(tenant, req.userId, (m) => this.service.policy(m, tenant));
  }
  @Put('policy') policySave(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: PolicyBody,
  ) {
    return this.configuration.policySave(tenant, req.userId, body);
  }
  @Get('workflows') workflows(@TenantId() tenant: string, @Req() req: AuthRequest) {
    return this.service.run(tenant, req.userId, (m) =>
      m.find(AccessWorkflow, { where: { tenantId: tenant }, order: { name: 'ASC' } }),
    );
  }
  @Post('workflows') workflowCreate(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: WorkflowBody,
  ) {
    return this.configuration.workflowSave(tenant, req.userId, body);
  }
  @Post('workflow-test') testWorkflow(@Body() body: WorkflowTestBody) {
    return {
      ...simulateWorkflow(validSteps(body.steps), body.forms ?? {}),
      simulation: true,
      note: 'Approvals are assumed successful. No people are resolved, messages sent or access changed.',
    };
  }
  @Post('workflows/:id') workflowUpdate(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: WorkflowBody,
  ) {
    return this.configuration.workflowSave(tenant, req.userId, body, id);
  }
  @Get('bindings') bindings(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Query() query: Record<string, string>,
  ) {
    return this.configuration.bindingsPage(tenant, req.userId, query);
  }
  @Post('bindings') bindingsSave(
    @TenantId() tenant: string,
    @Req() req: AuthRequest,
    @Body() body: BindingsBody,
  ) {
    return this.configuration.bindingsSave(tenant, req.userId, body);
  }
}
