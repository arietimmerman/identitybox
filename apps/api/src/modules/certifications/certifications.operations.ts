import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { personalWorkScope } from '../../platform/security/work-scope';
import { AuthRequest, TenantId } from '../authentication/auth.context';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import {
  CampaignBody,
  CertificationDecisionBody,
  CloseCampaignBody,
  ReassignBody,
  ReviewerTargetBody,
} from './certifications.dto';
import { pageOffset } from './certifications.policy';
import { Certifications } from './certifications.service';

@Controller('certification-campaigns')
@UseGuards(AuthGuard)
export class CertificationsController {
  constructor(private readonly service: Certifications) {}
  @Get('options')
  @UseGuards(TenantAdminGuard)
  options(@TenantId() t: string, @Req() r: AuthRequest) {
    return this.service.options(t, r.userId!);
  }
  @Get('targets')
  @UseGuards(TenantAdminGuard)
  targets(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Query('kind') kind: string,
    @Query('applicationId', new ParseUUIDPipe({ optional: true })) applicationId?: string,
    @Query('search') search?: string,
    @Query('offset') offset?: string,
  ) {
    return this.service.targets(
      t,
      r.userId!,
      kind,
      applicationId,
      search ?? '',
      pageOffset(offset),
    );
  }
  @Get() list(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Query('offset') offset?: string,
    @Query('scope') scope?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    return this.service.list(
      t,
      r.userId!,
      pageOffset(offset),
      personalWorkScope(scope),
      status ?? 'all',
      search ?? '',
    );
  }
  @Post()
  @UseGuards(TenantAdminGuard)
  create(@TenantId() t: string, @Req() r: AuthRequest, @Body() b: CampaignBody) {
    return this.service.create(t, r.userId!, b);
  }
  @Get('reviews') reviews(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('offset') offset?: string,
  ) {
    return this.service.reviewQueue(
      t,
      r.userId!,
      status ?? 'pending',
      search ?? '',
      pageOffset(offset),
    );
  }
  @Get(':id') details(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('offset') offset?: string,
    @Query('scope') scope?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    return this.service.details(
      t,
      r.userId!,
      id,
      pageOffset(offset),
      personalWorkScope(scope),
      status ?? 'all',
      search ?? '',
    );
  }
  @Post(':id/launch')
  @UseGuards(TenantAdminGuard)
  launch(@TenantId() t: string, @Req() r: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.launch(t, r.userId!, id);
  }
  @Post(':id/close')
  @UseGuards(TenantAdminGuard)
  close(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: CloseCampaignBody,
  ) {
    return this.service.close(t, r.userId!, id, b.comment ?? '');
  }
  @Post(':id/export')
  @UseGuards(TenantAdminGuard)
  export(@TenantId() t: string, @Req() r: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.export(t, r.userId!, id);
  }
  @Post(':id/items/:itemId/decision')
  decide(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() b: CertificationDecisionBody,
  ) {
    return this.service.decide(t, r.userId!, id, itemId, b);
  }
  @Get(':id/items/:itemId/reviewer-options')
  reviewerOptions(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Query('kind') kind?: string,
    @Query('search') search?: string,
    @Query('offset') offset?: string,
  ) {
    return this.service.reviewerOptions(t, r.userId!, id, itemId, kind, search, pageOffset(offset));
  }
  @Get(':id/items/:itemId/reviewer-options/:kind/:targetId')
  reviewerOption(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Param('kind') kind: string,
    @Param('targetId', ParseUUIDPipe) targetId: string,
  ) {
    return this.service.reviewerOptions(t, r.userId!, id, itemId, kind, '', 0, targetId);
  }
  @Post(':id/items/:itemId/reassignment-preview')
  reassignmentPreview(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() b: ReviewerTargetBody,
  ) {
    return this.service.reassignmentPreview(t, r.userId!, id, itemId, b);
  }
  @Post(':id/items/:itemId/reassign')
  reassign(
    @TenantId() t: string,
    @Req() r: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() b: ReassignBody,
  ) {
    return this.service.reassign(t, r.userId!, id, itemId, b);
  }
}
