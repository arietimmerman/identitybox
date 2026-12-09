import { HostingController } from '../hosting/hosting.controller';
import { PublicMcpController } from './public-mcp.controller';
import { OAuthDiscoveryController } from './oauth-discovery.controller';
import { OAuthController } from './oauth.controller';
import { ManagerController } from './manager.controller';
import { Module } from '@nestjs/common';
import { DomainModule } from '../domain.module';
import { AuthController } from './auth.controller';
import { OidcController } from './oidc.controller';

@Module({
  imports: [DomainModule],
  controllers: [
    HostingController,
    PublicMcpController,
    OAuthDiscoveryController,
    OAuthController,
    AuthController,
    OidcController,
    ManagerController,
  ],
})
export class AuthenticationHttpModule {}
