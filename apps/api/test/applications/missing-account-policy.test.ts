import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateSync } from 'class-validator';
import { ApplicationBody } from '../../src/modules/applications/applications.dto';

function errors(values: Partial<ApplicationBody>) {
  return validateSync(
    Object.assign(new ApplicationBody(), {
      name: 'Source',
      status: 'active',
      connectorType: 'csv',
      connectorConfig: {},
      ...values,
    }),
  );
}

test('missing-account policy accepts defaults, removal, keep, disable and optional percentage limits', () => {
  assert.equal(errors({}).length, 0);
  for (const missingAccountAction of ['delete', 'disable', 'keep'] as const)
    for (const missingAccountThresholdPercent of [undefined, null, 0, 10, 100])
      assert.equal(errors({ missingAccountAction, missingAccountThresholdPercent }).length, 0);
});

test('missing-account policy rejects invalid actions and thresholds', () => {
  for (const missingAccountThresholdPercent of [-1, 101, 0.5, '10', NaN, Infinity])
    assert.ok(
      errors({ missingAccountThresholdPercent: missingAccountThresholdPercent as number }).some(
        (e) => e.property === 'missingAccountThresholdPercent',
      ),
    );
  assert.ok(
    errors({ missingAccountAction: 'purge' as any }).some(
      (e) => e.property === 'missingAccountAction',
    ),
  );
});
