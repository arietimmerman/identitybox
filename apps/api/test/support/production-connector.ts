import { createConnector as create } from '../../src/modules/applications/connectors/connectors.registry';
import { tenantRuntime } from '../../src/platform/database/tenant-runtime';
/** Connector unit fixtures execute within an explicitly authenticated production tenant. */
export const createConnector: typeof create = (type, config, context) =>
  tenantRuntime.run({ tenantId: context.tenant, mode: 'production' }, () =>
    create(type, config, context),
  );
