import { classifyApiError } from './api-error';
import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { logError } from '../../platform/observability/error-logging';

@Catch()
export class ErrorLoggingFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<Request & { userId?: string; impersonatorId?: string }>();
    const response = http.getResponse<Response>();
    const { status, detail: body } = classifyApiError(error);
    const connectionFailure =
      status >= 400 && /^\/(?:mcp(?:\/|$)|\.well-known\/oauth-)/.test(request.path);
    if (status >= 500 || connectionFailure) {
      const requestId = randomUUID();
      logError(status >= 500 ? error : new Error('MCP connection request rejected'), {
        event: status >= 500 ? 'http.error' : 'mcp.rejected',
        requestId,
        status,
        method: request.method,
        // Route templates exclude query tokens and user-supplied path values.
        route: request.route?.path ?? 'unmatched',
        userId: request.userId,
        impersonatorId: request.impersonatorId,
      });
      if (!response.headersSent) response.setHeader('X-Request-Id', requestId);
    }
    if (response.headersSent) {
      response.end();
      return;
    }
    response
      .status(status)
      .json(typeof body === 'string' ? { statusCode: status, message: body } : body);
  }
}
