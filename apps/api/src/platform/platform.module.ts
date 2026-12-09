import { MailDelivery } from './mail/mail-delivery';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { databaseOptions } from './database/data-source';
import { TenantContext } from './database/tenant-context';
import { TransformService } from './transforms/service';

@Module({
  imports: [TypeOrmModule.forRoot(databaseOptions())],
  providers: [TenantContext, TransformService, MailDelivery],
  exports: [TenantContext, TransformService, MailDelivery],
})
export class PlatformModule {}
