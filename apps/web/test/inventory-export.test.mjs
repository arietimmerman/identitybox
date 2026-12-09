import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectInventoryExport } from '../src/features/applications/inventory-export.ts';

test('collects every page, includes one header and BOM, and reports progress', async () => {
  const paths = [],
    counts = [];
  const result = await collectInventoryExport(
    async (path) => {
      paths.push(path);
      const last = paths.length === 2;
      return {
        filename: 'app-accounts.csv',
        header: '"id"\r\n',
        csv: last ? '"2"\r\n' : '"1"\r\n',
        count: 1,
        nextCursor: last ? null : 'cursor',
      };
    },
    'app',
    'accounts',
    (count) => counts.push(count),
  );
  assert.deepEqual(paths, [
    'applications/app/export?kind=accounts',
    'applications/app/export?kind=accounts&after=cursor',
  ]);
  assert.deepEqual(counts, [1, 2]);
  assert.equal(result.count, 2);
  assert.equal(result.filename, 'app-accounts.csv');
  assert.deepEqual(
    [...new Uint8Array(await result.blob.arrayBuffer()).slice(0, 3)],
    [239, 187, 191],
  );
  assert.equal(await result.blob.text(), '"id"\r\n"1"\r\n"2"\r\n');
});

test('empty exports still have headers; failed pages do not produce a partial download', async () => {
  const result = await collectInventoryExport(
    async () => ({ filename: 'empty.csv', header: 'id\r\n', csv: '', count: 0, nextCursor: null }),
    'app',
    'entitlements',
    () => {},
  );
  assert.equal(await result.blob.text(), 'id\r\n');
  let calls = 0;
  await assert.rejects(
    collectInventoryExport(
      async () => {
        if (calls++) throw new Error('Connection lost');
        return {
          filename: 'app.csv',
          header: 'id\r\n',
          csv: '1\r\n',
          count: 1,
          nextCursor: 'next',
        };
      },
      'app',
      'memberships',
      () => {},
    ),
    /Connection lost/,
  );
});
