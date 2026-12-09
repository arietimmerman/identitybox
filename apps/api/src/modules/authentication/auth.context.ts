import { createParamDecorator, ExecutionContext, ParseUUIDPipe } from '@nestjs/common';
import { Request } from 'express';
import { createHash } from 'node:crypto';

export const TenantId = createParamDecorator(async (_data: unknown, context: ExecutionContext) => {
  const value = context.switchToHttp().getRequest<Request>().headers['x-tenant-id'];
  return new ParseUUIDPipe().transform(typeof value === 'string' ? value : '', { type: 'custom' });
});

export type AuthRequest = Request & {
  userId: string;
  anonymousDemo?: boolean;
  impersonatorId?: string;
  oauthClientId?: string;
};

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export const isDevelopment = () => process.env.NODE_ENV === 'development';
