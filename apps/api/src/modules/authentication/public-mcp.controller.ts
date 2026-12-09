import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  Res,
  Header,
  HttpCode,
  HttpException,
  UseFilters,
  ValidationPipe,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { OAuthErrorFilter } from '../../platform/security/oauth-error.filter';
import { OAuthAuthorizeBody, OAuthRegistrationBody, OAuthTokenBody } from './oauth.dto';
import { PublicMcp, unpackMcpCredential } from './public-mcp.service';
import { oauthOrigin } from './oauth-metadata';

@Controller('auth/mcp')
@UseFilters(OAuthErrorFilter)
export class PublicMcpController {
  private readonly attempts = new Map<string, { count: number; until: number }>();
  constructor(private readonly mcp: PublicMcp) {}
  private limit(req: Request, kind: string) {
    const now = Date.now();
    for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
    const key = kind + ':' + req.ip;
    const value = this.attempts.get(key) ?? { count: 0, until: now + 60000 };
    if (
      (!this.attempts.has(key) && this.attempts.size >= 10000) ||
      ++value.count > (kind === 'register' ? 10 : 120)
    )
      throw new HttpException('Try again later', 429);
    this.attempts.set(key, value);
  }
  @Post('register')
  @Header('Cache-Control', 'no-store')
  async register(@Req() req: Request, @Body() input: unknown) {
    this.limit(req, 'register');
    const body = await new ValidationPipe({ transform: true, whitelist: true }).transform(input, {
      type: 'body',
      metatype: OAuthRegistrationBody,
    });
    return this.mcp.register(body);
  }
  @Get('authorize')
  @Header('Cache-Control', 'no-store')
  async start(@Query() body: OAuthAuthorizeBody, @Res() res: Response) {
    await this.mcp.describe(body);
    res.redirect(`${oauthOrigin()}/?mcp=${encodeURIComponent(JSON.stringify(body))}`);
  }
  @Post('describe')
  @Header('Cache-Control', 'no-store')
  describe(@Body() body: OAuthAuthorizeBody) {
    return this.mcp.describe(body);
  }
  @Post('token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  async token(@Req() req: Request, @Body() input: Record<string, unknown>) {
    this.limit(req, 'token');
    const body = { ...input };
    const basic = req.headers.authorization;
    if (basic) {
      if (!basic.startsWith('Basic ') || body.client_secret)
        throw new HttpException({ error: 'invalid_client' }, 401);
      try {
        const decoded = Buffer.from(basic.slice(6), 'base64').toString('utf8');
        const colon = decoded.indexOf(':');
        if (colon < 0) throw new Error();
        const id = decodeURIComponent(decoded.slice(0, colon));
        if (body.client_id && body.client_id !== id) throw new Error();
        body.client_id = id;
        body.client_secret = decodeURIComponent(decoded.slice(colon + 1));
      } catch {
        throw new HttpException({ error: 'invalid_client' }, 401);
      }
    }
    try {
      // Validate the routed refresh token separately, then apply the existing DTO to its secret.
      const refresh = body.refresh_token;
      if (refresh !== undefined) body.refresh_token = unpackMcpCredential(refresh).secret;
      const valid = await new ValidationPipe({ transform: true, whitelist: true }).transform(body, {
        type: 'body',
        metatype: OAuthTokenBody,
      });
      if (!valid.client_id) throw new HttpException({ error: 'invalid_client' }, 401);
      if (refresh !== undefined) valid.refresh_token = refresh;
      return await this.mcp.token(
        valid,
        basic ? 'client_secret_basic' : valid.client_secret ? 'client_secret_post' : 'none',
      );
    } catch (error) {
      if (error instanceof HttpException && [400, 401, 404].includes(error.getStatus()))
        throw new HttpException(
          { error: error.getStatus() === 401 ? 'invalid_client' : 'invalid_grant' },
          error.getStatus() === 401 ? 401 : 400,
        );
      throw error;
    }
  }
}
