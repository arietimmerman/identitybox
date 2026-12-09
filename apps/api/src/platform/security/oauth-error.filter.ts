import { ArgumentsHost, Catch, HttpException, ExceptionFilter } from '@nestjs/common';
import { logError } from '../observability/error-logging';
import { randomUUID } from 'node:crypto';
/** OAuth clients need protocol error codes, including for DTO/parameter validation failures. */
@Catch(HttpException)
export class OAuthErrorFilter implements ExceptionFilter {
  catch(error: HttpException, host: ArgumentsHost) {
    const status = error.getStatus();
    if (status >= 500) {
      const request = host.switchToHttp().getRequest();
      const requestId = randomUUID();
      logError(error, {
        event: 'http.error',
        requestId,
        status,
        method: request.method,
        route: request.route?.path ?? 'oauth',
        userId: request.userId,
      });
      host.switchToHttp().getResponse().status(status).setHeader('X-Request-Id', requestId).json({
        error: 'server_error',
        error_description: 'Authorization service unavailable',
        requestId,
      });
      return;
    }
    const { path } = host.switchToHttp().getRequest();
    const response = host.switchToHttp().getResponse();
    const detail = error.getResponse();
    const code =
      typeof detail === 'object' &&
      'error' in detail &&
      typeof detail.error === 'string' &&
      /^[a-z_]+$/.test(detail.error)
        ? detail.error
        : status === 401
          ? 'invalid_client'
          : status === 429
            ? 'temporarily_unavailable'
            : path.endsWith('/register')
              ? 'invalid_client_metadata'
              : status === 403
                ? 'access_denied'
                : 'invalid_request';
    const request = host.switchToHttp().getRequest();
    const requestId = randomUUID();
    // Use a fixed message and protocol code: exception messages can contain submitted secrets.
    logError(new Error('OAuth request rejected'), {
      event: 'oauth.rejected',
      requestId,
      status,
      oauthError: code,
      method: request.method,
      route: request.route?.path ?? 'oauth',
    });
    response.setHeader('X-Request-Id', requestId);
    if (status === 429) response.setHeader('Retry-After', '60');
    if (status === 401 && request.headers?.authorization?.startsWith('Basic '))
      response.setHeader('WWW-Authenticate', 'Basic realm="OAuth"');
    response.setHeader('Cache-Control', 'no-store');
    response.status(status).json({ error: code, error_description: error.message });
  }
}
