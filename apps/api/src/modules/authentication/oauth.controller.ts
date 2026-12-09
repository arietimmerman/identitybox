import { OAuthErrorFilter } from '../../platform/security/oauth-error.filter';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
  ForbiddenException,
  Header,
  HttpCode,
  HttpException,
  Post,
  Req,
  UseGuards,
  ValidationPipe,
  UseFilters,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { AuthRequest, TenantId } from './auth.context';
import { AuthGuard } from './auth.guard';
import { OAuthAuthorizeBody, OAuthTokenBody, OAuthRegistrationBody } from './oauth.dto';
import { OAuthClients } from './oauth.service';
@Controller('auth/oauth')
@UseFilters(OAuthErrorFilter)
export class OAuthController {
  private readonly attempts = new Map<string, { count: number; until: number }>();
  constructor(private readonly clients: OAuthClients) {}
  private limit(req: Request, tenant: string, endpoint: 'register' | 'token') {
    const now = Date.now();
    for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
    const key = `${endpoint}:${tenant}:${req.ip ?? 'unknown'}`;
    const value = this.attempts.get(key) ?? { count: 0, until: now + 60000 };
    if (
      (!this.attempts.has(key) && this.attempts.size >= 10000) ||
      ++value.count > (endpoint === 'register' ? 10 : 120)
    )
      throw new HttpException('Try again later', 429);
    this.attempts.set(key, value);
  }
  @Post(':tenant/register')
  @Header('Cache-Control', 'no-store')
  async register(
    @Param('tenant', ParseUUIDPipe) tenant: string,
    @Req() req: Request,
    @Body() input: unknown,
  ) {
    this.limit(req, tenant, 'register');
    const body = await new ValidationPipe({ transform: true, whitelist: true }).transform(input, {
      type: 'body',
      metatype: OAuthRegistrationBody,
    });
    return this.clients.register(tenant, body);
  }
  @Get(':tenant/authorize')
  @Header('Cache-Control', 'no-store')
  async start(
    @Param('tenant', ParseUUIDPipe) tenant: string,
    @Query() body: OAuthAuthorizeBody,
    @Res() response: Response,
  ) {
    await this.clients.describe(tenant, body);
    const origin =
      process.env.APP_ORIGIN ??
      (process.env.NODE_ENV === 'development' ? 'http://localhost:5173' : '');
    if (!origin) throw new ForbiddenException('Application origin is not configured');
    response.redirect(
      `${origin.replace(/\/$/, '')}/${tenant}/?oauth=${encodeURIComponent(JSON.stringify(body))}`,
    );
  }
  @Post('describe')
  @Header('Cache-Control', 'no-store')
  describe(@TenantId() tenant: string, @Body() body: OAuthAuthorizeBody) {
    return this.clients.describe(tenant, body);
  }
  @Post('authorize')
  @UseGuards(AuthGuard)
  @Header('Cache-Control', 'no-store')
  authorize(@TenantId() tenant: string, @Req() req: AuthRequest, @Body() body: OAuthAuthorizeBody) {
    if (req.oauthClientId)
      throw new ForbiddenException('Use a direct human login to authorize a client');
    return this.clients.authorize(
      tenant,
      req.userId,
      body,
      req.impersonatorId ? req.headers.authorization : undefined,
    );
  }
  @Post(['token', ':tenant/token'])
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  async token(
    @Param('tenant') tenantPath: string | undefined,
    @Req() req: Request,
    @Body() body: OAuthTokenBody,
  ) {
    const tenant = await new ParseUUIDPipe().transform(
      tenantPath ??
        (typeof req.headers['x-tenant-id'] === 'string' ? req.headers['x-tenant-id'] : ''),
      {
        type: 'custom',
      },
    );
    const basic = req.headers.authorization;
    if (basic) {
      if (!basic.startsWith('Basic ') || body.client_secret)
        throw new HttpException({ error: 'invalid_client' }, 401);
      const decoded = Buffer.from(basic.slice(6), 'base64').toString('utf8');
      const colon = decoded.indexOf(':');
      if (colon < 0) throw new HttpException({ error: 'invalid_client' }, 401);
      try {
        const id = decodeURIComponent(decoded.slice(0, colon));
        if (body.client_id && body.client_id !== id) throw new Error();
        body.client_id = await new ParseUUIDPipe().transform(id, { type: 'custom' });
        body.client_secret = decodeURIComponent(decoded.slice(colon + 1));
      } catch {
        throw new HttpException({ error: 'invalid_client' }, 401);
      }
    }
    if (!body.client_id || (body.client_secret && body.client_secret.length > 200))
      throw new HttpException({ error: 'invalid_client' }, 401);
    this.limit(req, tenant, 'token');
    try {
      return await this.clients.token(
        tenant,
        body,
        basic ? 'client_secret_basic' : body.client_secret ? 'client_secret_post' : 'none',
      );
    } catch (error) {
      if (error instanceof HttpException && [400, 401].includes(error.getStatus()))
        throw new HttpException(
          {
            error:
              error.getStatus() === 401
                ? 'invalid_client'
                : body.grant_type !== 'client_credentials'
                  ? 'invalid_grant'
                  : 'unauthorized_client',
            error_description: error.message,
          },
          error.getStatus(),
        );
      throw error;
    }
  }
}
