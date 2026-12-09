import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  batchInventory,
  emptyInventory,
} from '../../src/modules/applications/connectors/inventory-batches';

test('inventory batches apply backpressure without consuming or buffering the remaining source', async () => {
  let read = 0,
    closed = false;
  async function* source() {
    try {
      for (let i = 0; i < 1000000; i++) {
        read++;
        yield {
          ...emptyInventory(),
          authorizations: [
            { externalId: String(i), name: `Entitlement ${i}`, kind: 'group', attributes: {} },
          ],
        };
      }
    } finally {
      closed = true;
    }
  }
  for await (const batch of batchInventory(source())) {
    assert.equal(batch.authorizations.length, 1000);
    assert.equal(read, 1000);
    break;
  }
  assert.equal(closed, true);
});

test('large records flush at the byte target and interrupted sources do not appear complete', async () => {
  async function* source() {
    for (let i = 0; i < 8; i++)
      yield {
        ...emptyInventory(),
        accounts: [
          {
            externalId: String(i),
            username: 'User',
            status: 'active' as const,
            attributes: { data: 'x'.repeat(1024 * 1024) },
          },
        ],
      };
    throw new Error('download interrupted');
  }
  let batches = 0;
  await assert.rejects(async () => {
    for await (const batch of batchInventory(source())) {
      batches++;
      assert.ok(batch.accounts.length <= 3);
    }
  }, /download interrupted/);
  assert.equal(batches, 2);
});
