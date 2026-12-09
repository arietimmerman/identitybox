import { ForbiddenException } from '@nestjs/common';
import { tenantRuntime } from '../../../platform/database/tenant-runtime';
import type { BasicConnector, ConnectorContext } from './basic.connector';

/** Guard execution, not capability inspection: editors must remain usable in sandboxes. */
export function sandboxGuard(
  connector: BasicConnector,
  context: ConnectorContext,
  localInventory = false,
): BasicConnector {
  const runtime = tenantRuntime.getStore();
  const check = async () => {
    const mode = context.database
      ? await context.database(async (m) => {
          const [row] = await m.query('SELECT mode,lifecycle FROM tenants WHERE id=$1', [
            context.tenant,
          ]);
          return row?.lifecycle === 'ready' ? row.mode : undefined;
        })
      : runtime?.tenantId === context.tenant
        ? runtime.mode
        : undefined;
    if (mode !== 'production')
      throw new ForbiddenException('External execution is blocked by sandbox policy');
  };
  const methods = new Set(['sampleAccounts', 'provision', 'findAccount', 'readMembership']);
  return new Proxy(connector, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (property === 'aggregate')
        return async function* (...args: unknown[]) {
          if (!localInventory) await check();
          yield* value.apply(target, args);
        };
      if (methods.has(String(property)))
        return async (...args: unknown[]) => {
          if (!(localInventory && property === 'sampleAccounts')) await check();
          return value.apply(target, args);
        };
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
