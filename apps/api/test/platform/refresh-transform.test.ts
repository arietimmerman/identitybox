import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import {
  refreshFailureMessage,
  refreshTransform,
} from '../../src/platform/transforms/refresh-transform';

test('runner throttling waits through a minute-long rate window without replaying earlier work', async () => {
  let elapsed = 0,
    calls = 0;
  const value = await refreshTransform(
    async () => {
      calls++;
      if (elapsed < 60000) throw new HttpException('Transform runner is busy', 429);
      return 'transformed';
    },
    async (ms) => {
      elapsed += ms;
    },
  );
  assert.equal(value, 'transformed');
  assert.equal(elapsed, 61000);
  assert.equal(calls, 7);
});

test('temporary runner outages recover, and sustained outages stop after bounded retries', async () => {
  let calls = 0;
  assert.equal(
    await refreshTransform(
      async () => {
        if (++calls < 3) throw new ServiceUnavailableException('Runner unavailable');
        return 'recovered';
      },
      async () => {},
    ),
    'recovered',
  );
  calls = 0;
  await assert.rejects(
    refreshTransform(
      async () => {
        calls++;
        throw new ServiceUnavailableException('Runner unavailable');
      },
      async () => {},
    ),
    /Runner unavailable/,
  );
  assert.equal(calls, 3);
});

test('invalid scripts are not retried and task errors retain safe diagnostics', async () => {
  const error = new BadRequestException('Custom transform failed. Check the script.');
  await assert.rejects(
    refreshTransform(
      async () => {
        throw error;
      },
      async () => {
        assert.fail('Invalid scripts must not retry');
      },
    ),
    /Custom transform failed/,
  );
  assert.equal(refreshFailureMessage(error), error.message);
  assert.equal(
    refreshFailureMessage(new ServiceUnavailableException('Transform runner is unavailable.')),
    'Transform runner is unavailable.',
  );
  assert.ok(!refreshFailureMessage(new Error('database parameters: secret')).includes('secret'));
});
