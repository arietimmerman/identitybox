import { ConnectorConnectionError } from '../../platform/security/connector-error';
import { HttpException } from '@nestjs/common';
import { z } from 'zod';

/** A single classification for HTTP and MCP; transports only format the envelope. */
export function classifyApiError(error: unknown) {
  if (error instanceof ConnectorConnectionError)
    return { status: error.getStatus(), detail: error.detail };
  if ((error as any)?.driverError?.constraint === 'inherited_fork_evidence')
    return {
      status: 409,
      detail:
        'Inherited fork evidence cannot be resumed or modified. Create new work in this tenant.',
    };
  const lifecycleErrors: Record<string, string> = {
    fork_login_access:
      'Provision platform login access and an email address for an active identity before granting fork access.',
    fork_busy: 'A tenant copy is already in progress.',
    fork_idempotency: 'This idempotency key belongs to a different fork request.',
    demo_local_only:
      'Public demos require local data without external integrations or credentials.',
    tenant_mode_transition: 'This tenant mode transition is not available.',
    fork_confirmation: 'Confirm the exact fork tenant name.',
    fork_schema_review: 'Tenant copying is unavailable until its schema policy has been updated.',
  };
  const lifecycleMessage = lifecycleErrors[(error as any)?.driverError?.constraint];
  if (lifecycleMessage) return { status: 409, detail: lifecycleMessage };
  const code = (error as any)?.driverError?.code;
  const status =
    error instanceof z.ZodError
      ? 400
      : error instanceof HttpException
        ? error.getStatus()
        : ['23505', '23503'].includes(code)
          ? 409
          : code === '23514'
            ? 400
            : 500;
  const detail =
    status >= 500
      ? 'Internal server error'
      : error instanceof z.ZodError
        ? error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
        : error instanceof HttpException
          ? error.getResponse()
          : code === '23505'
            ? 'A resource with this unique value already exists'
            : code === '23503'
              ? 'A related resource is missing or this resource is still referenced'
              : 'Resource violates a data constraint';
  return { status, detail };
}
