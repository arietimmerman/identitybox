import { AsyncLocalStorage } from 'node:async_hooks';

// Set only from a server-validated session, never from client-supplied actor headers.
export const requestAttribution = new AsyncLocalStorage<{
  tenantId: string;
  userId: string;
  anonymousDemo?: boolean;
  impersonatorId?: string;
  oauthClientId?: string;
}>();
