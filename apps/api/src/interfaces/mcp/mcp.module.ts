import { Module } from '@nestjs/common';
import { DomainModule } from '../../modules/domain.module';
import { ApiModule } from '../api/api.module';
import { McpApi } from './mcp-api.service';
import { McpController } from './mcp.controller';

@Module({ imports: [DomainModule, ApiModule], controllers: [McpController], providers: [McpApi] })
export class McpModule {}
