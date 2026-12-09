import type { InventoryBatch } from './connector.types';

export const emptyInventory = (): InventoryBatch => ({
  accounts: [],
  authorizations: [],
  memberships: [],
});

/** Split one bounded provider response; callers must never collect an entire remote inventory. */
export function* inventoryBatches(page: InventoryBatch): Generator<InventoryBatch> {
  const length = Math.max(
    page.accounts.length,
    page.authorizations.length,
    page.memberships.length,
  );
  for (let offset = 0; offset < length; offset += 1000)
    yield {
      accounts: page.accounts.slice(offset, offset + 1000),
      authorizations: page.authorizations.slice(offset, offset + 1000),
      memberships: page.memberships.slice(offset, offset + 1000),
    };
}

/** Coalesce small producer emissions while applying backpressure at the database batch size. */
export async function* batchInventory(
  source: AsyncIterable<InventoryBatch>,
): AsyncGenerator<InventoryBatch> {
  let batch = emptyInventory();
  let bytes = 0;
  for await (const page of source) {
    for (const kind of ['accounts', 'authorizations', 'memberships'] as const) {
      for (const row of page[kind]) {
        const rowBytes = Buffer.byteLength(JSON.stringify(row));
        if (bytes && bytes + rowBytes > 4 * 1024 * 1024) {
          yield batch;
          batch = emptyInventory();
          bytes = 0;
        }
        (batch[kind] as unknown[]).push(row);
        bytes += rowBytes;
        if (batch[kind].length === 1000) {
          yield batch;
          batch = emptyInventory();
          bytes = 0;
        }
      }
    }
  }
  if (batch.accounts.length || batch.authorizations.length || batch.memberships.length) yield batch;
}

export async function sampleInventory(source: AsyncIterable<InventoryBatch>) {
  const accounts: InventoryBatch['accounts'] = [];
  const counts = new Map<string, number>();
  for await (const batch of source)
    for (const account of batch.accounts) {
      const type = account.accountType ?? 'user';
      if ((counts.get(type) ?? 0) >= 100) continue;
      counts.set(type, (counts.get(type) ?? 0) + 1);
      accounts.push(account);
    }
  return accounts;
}
