import { unpackMcpCredential } from './public-mcp.service';
import { DataSource } from 'typeorm';
import { mcpResource, resourceMetadataUrl, oauthOrigin } from './oauth-metadata';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ParseUUIDPipe,
  UnauthorizedException,
  HttpException,
} from '@nestjs/common';
import { AuthRequest } from './auth.context';
import { AuthService } from './auth.service';

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly demoRequests = new Map<string, { count: number; until: number }>();
  private limitDemo(req: AuthRequest) {
    const now = Date.now();
    for (const [key, value] of this.demoRequests)
      if (value.until <= now) this.demoRequests.delete(key);
    const key = req.ip ?? 'unknown';
    const entry = this.demoRequests.get(key) ?? { count: 0, until: now + 60000 };
    if ((!this.demoRequests.has(key) && this.demoRequests.size >= 10000) || ++entry.count > 600)
      throw new HttpException('Try again later', 429);
    this.demoRequests.set(key, entry);
  }
  constructor(
    private readonly auth: AuthService,
    private readonly source: DataSource,
  ) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const mcpTenant = /^\/mcp\/([0-9a-f-]{36})\/?$/i.exec(req.path ?? '')?.[1]?.toLowerCase();
    if (mcpTenant) {
      if (req.headers['x-tenant-id'] && req.headers['x-tenant-id'] !== mcpTenant)
        throw new UnauthorizedException('Tenant header conflicts with MCP URL');
      req.headers['x-tenant-id'] = mcpTenant;
    }
    let authorization = req.headers.authorization;
    const publicMcp =
      /^\/mcp\/?$/.test(req.path ?? '') &&
      (!req.headers['x-tenant-id'] ||
        /^Bearer [0-9a-f-]{36}\./i.test(req.headers.authorization ?? ''));
    if (publicMcp) {
      try {
        const credential = unpackMcpCredential(
          (req.headers.authorization ?? '').replace(/^Bearer /, ''),
        );
        if (req.headers['x-tenant-id'] && req.headers['x-tenant-id'] !== credential.tenant)
          throw new UnauthorizedException('Tenant header conflicts with MCP grant');
        req.headers['x-tenant-id'] = credential.tenant;
        authorization = `Bearer ${credential.secret}`;
      } catch (error) {
        context
          .switchToHttp()
          .getResponse()
          ?.setHeader(
            'WWW-Authenticate',
            `Bearer resource_metadata="${oauthOrigin()}/.well-known/oauth-protected-resource/mcp", scope="identitybox"`,
          );
        throw error;
      }
    }
    const tenant = await new ParseUUIDPipe().transform(
      typeof req.headers['x-tenant-id'] === 'string' ? req.headers['x-tenant-id'] : '',
      { type: 'custom' },
    );
    if (
      !req.headers.authorization &&
      !mcpTenant &&
      ((req.path ?? '').startsWith('/api/v1/') ||
        (req.path === '/auth/session' && req.method === 'GET'))
    ) {
      const [demo] = await this.source.query('SELECT * FROM public_demo($1)', [tenant]);
      if (demo) {
        if (!req.anonymousDemo) this.limitDemo(req);
        req.userId = '00000000-0000-0000-0000-000000000000';
        req.anonymousDemo = true;
        return true;
      }
    }
    let session;
    try {
      session = await this.auth.validateSession(
        tenant,
        authorization,
        publicMcp ? `${oauthOrigin()}/mcp` : mcpTenant ? mcpResource(tenant) : undefined,
      );
    } catch (error) {
      if ((mcpTenant || publicMcp) && error instanceof HttpException && error.getStatus() === 404)
        error = new UnauthorizedException('Session expired or invalid');
      if ((mcpTenant || publicMcp) && error instanceof HttpException && error.getStatus() === 401)
        context
          .switchToHttp()
          .getResponse()
          ?.setHeader(
            'WWW-Authenticate',
            `Bearer resource_metadata="${publicMcp ? `${oauthOrigin()}/.well-known/oauth-protected-resource/mcp` : resourceMetadataUrl(tenant)}", scope="identitybox"`,
          );
      throw error;
    }
    const [demo] = await this.source.query('SELECT * FROM public_demo($1)', [tenant]);
    if (
      demo &&
      !mcpTenant &&
      !publicMcp &&
      !(await this.auth.isAdministrator(tenant, session.userId))
    ) {
      this.limitDemo(req);
      req.userId = '00000000-0000-0000-0000-000000000000';
      req.anonymousDemo = true;
      return true;
    }
    req.userId = session.userId;
    req.oauthClientId = session.oauthClientId;
    req.impersonatorId = session.impersonatorId;
    return true;
  }
}
