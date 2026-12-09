import { WorkloadIdentityController } from './interfaces/http/workload-identity.controller';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AttributionInterceptor } from './modules/authentication/attribution.interceptor';
import { Module } from '@nestjs/common';
import { McpModule } from './interfaces/mcp/mcp.module';
import { ApiModule } from './interfaces/api/api.module';
import { AuthenticationHttpModule } from './modules/authentication/authentication-http.module';
import { TenantPageController, WebHtmlShell } from './interfaces/http/tenant-page.controller';

@Module({
  imports: [McpModule, ApiModule, AuthenticationHttpModule],
  controllers: [TenantPageController, WorkloadIdentityController],
  providers: [WebHtmlShell, { provide: APP_INTERCEPTOR, useClass: AttributionInterceptor }],
})
export class AppModule {}
