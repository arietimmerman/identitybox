import { AsyncLocalStorage } from 'node:async_hooks';
import { ForbiddenException } from '@nestjs/common';

export type TenantMode = 'production' | 'sandbox' | 'demo';
export type TenantRuntime = {
  tenantId: string;
  mode: TenantMode;
  credentialProviderLinks?: Record<string, string> | null;
};
export const tenantRuntime = new AsyncLocalStorage<TenantRuntime>();

/** A tenant mode is loaded from PostgreSQL, never accepted from request headers. */
export function assertExternalExecution(tenantId: string): void {
  const runtime = tenantRuntime.getStore();
  if (!runtime || runtime.tenantId !== tenantId || runtime.mode !== 'production')
    throw new ForbiddenException('External execution is blocked by sandbox policy');
}
