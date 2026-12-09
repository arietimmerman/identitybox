import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serialJobs } from '../../src/platform/jobs/serial-jobs';

test('compact jobs do not overlap and a failed job does not block subsequent work', async () => {
  const run = serialJobs();
  const events: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = run(async () => {
    events.push('first');
    await gate;
    events.push('done');
  });
  const failure = run(async () => {
    events.push('failed');
    throw new Error('retry me');
  });
  const rejected = assert.rejects(failure, /retry me/);
  const last = run(async () => {
    events.push('last');
    return 42;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['first']);
  release();
  await first;
  await rejected;
  assert.equal(await last, 42);
  assert.deepEqual(events, ['first', 'done', 'failed', 'last']);
});
