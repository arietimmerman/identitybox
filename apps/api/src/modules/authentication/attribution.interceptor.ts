import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { requestAttribution } from '../../platform/database/request-attribution';
import { AuthRequest } from './auth.context';

@Injectable()
export class AttributionInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    return new Observable((subscriber) =>
      requestAttribution.run(
        {
          tenantId: String(req.headers['x-tenant-id']),
          userId: req.userId,
          anonymousDemo: req.anonymousDemo,
          impersonatorId: req.impersonatorId,
          oauthClientId: req.oauthClientId,
        },
        () => next.handle().subscribe(subscriber),
      ),
    );
  }
}
