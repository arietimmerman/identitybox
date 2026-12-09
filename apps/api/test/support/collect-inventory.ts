import type { BasicConnector } from '../../src/modules/applications/connectors/basic.connector';
import { validateSnapshot } from '../../src/modules/applications/connectors/definitions/webservices/operations';
import { emptyInventory } from '../../src/modules/applications/connectors/inventory-batches';

/** Small fixtures only. Production persists each page instead of collecting it. */
export async function collectInventory(connector: BasicConnector, csv?: string) {
  const result = emptyInventory();
  for await (const batch of connector.aggregate(csv, async function* () {
    yield result.accounts;
  })) {
    for (const kind of ['accounts', 'authorizations', 'memberships'] as const) {
      if (batch[kind].length > 1000) throw new Error('Unbounded connector batch');
      (result[kind] as unknown[]).push(...batch[kind]);
    }
  }
  for (const edge of result.memberships) {
    if (edge.accountIsAlias) {
      const account = result.accounts.find(
        (a) =>
          (a.accountType ?? 'user') === (edge.accountType ?? 'user') &&
          a.aliases?.includes(edge.account),
      );
      if (account) edge.account = account.externalId;
    }
    if (edge.inferAccountType) {
      const types = [
        ...new Set(
          result.accounts
            .filter((a) => a.externalId === edge.account)
            .map((a) => a.accountType ?? 'user'),
        ),
      ];
      if (types.length > 1) throw new Error('Aggregation membership external ID is ambiguous');
      if (types.length) edge.accountType = types[0];
    }
    if (edge.inferEntitlementType) {
      const types = [
        ...new Set(
          result.authorizations
            .filter((a) => a.externalId === edge.authorization)
            .map((a) => a.kind),
        ),
      ];
      if (types.length > 1) throw new Error('Aggregation membership external ID is ambiguous');
      if (types.length) edge.entitlementType = types[0];
    }
  }
  result.memberships = result.memberships
    .filter(
      (edge) =>
        (!edge.skipUnknownAccount ||
          result.accounts.some(
            (a) =>
              a.externalId === edge.account &&
              (a.accountType ?? 'user') === (edge.accountType ?? 'user'),
          )) &&
        (!edge.skipUnknownAuthorization ||
          result.authorizations.some(
            (a) =>
              a.externalId === edge.authorization && a.kind === (edge.entitlementType ?? 'group'),
          )),
    )
    .map(
      ({
        accountIsAlias: _alias,
        skipUnknownAccount: _a,
        skipUnknownAuthorization: _g,
        inferAccountType: _at,
        inferEntitlementType: _et,
        ...edge
      }) => edge,
    );
  result.accounts = result.accounts.map(({ aliases: _aliases, ...account }) => account);
  validateSnapshot(result);
  return result;
}

export function collectBatches(
  source: AsyncIterable<
    import('../../src/modules/applications/connectors/connector.types').InventoryBatch
  >,
) {
  return collectInventory({ aggregate: () => source } as BasicConnector);
}
