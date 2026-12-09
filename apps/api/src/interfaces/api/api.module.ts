import { Module } from '@nestjs/common';
import { DomainModule } from '../../modules/domain.module';
import { DomainInvoker } from './domain-invoker.service';
import { domainOperationHandlers } from './domain-operations.registry';
import { ManagementApi } from './api.service';
import { ApiController } from './api.controller';
import { OpenApiController } from './openapi.controller';

@Module({
  imports: [DomainModule],
  controllers: [OpenApiController, ApiController],
  exports: [ManagementApi],
  providers: [ManagementApi, DomainInvoker, ...domainOperationHandlers],
})
export class ApiModule {}
