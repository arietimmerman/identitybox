import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validOffset, validSearch } from '../../src/platform/validation/pagination';
test('pagination preserves strict integer and endpoint-specific boundaries', () => {
  for (const value of [-1, 0.5, NaN, Infinity, '0', null, undefined, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(validOffset(value), false);
  assert.equal(validOffset(0), true);
  assert.equal(validOffset(10000000, 10000000), true);
  assert.equal(validOffset(10000001, 10000000), false);
  assert.equal(validOffset(1000001, 1000000), false);
});
test('search validation does not coerce values or trim before enforcing length', () => {
  assert.equal(validSearch(''), true);
  assert.equal(validSearch(' '.repeat(200)), true);
  assert.equal(validSearch(' '.repeat(201)), false);
  assert.equal(validSearch(123), false);
  assert.equal(validSearch(['a']), false);
});
