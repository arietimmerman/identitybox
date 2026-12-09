import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AttributeMapping,
  evaluateAsync,
  evaluateSync,
  prepareRules,
  validatePrepared,
  validateRules,
} from '../../src/platform/transforms/core';

test('provisioning joins automatic attributes without declared inputs and preserves aliases', () => {
  const rule: AttributeMapping = {
    target: 'label',
    missing: 'error',
    transforms: [{ op: 'joinFields', fields: ['firstName', 'surname'], value: ' ' }],
  };
  assert.throws(() => validateRules([rule]), /configured inputs/);
  validateRules([rule], true);
  const identity = { attributes: { firstName: 'Alice', surname: 'Smith' } };
  const prepared = prepareRules({ identity }, [rule], identity.attributes);
  assert.equal(evaluateSync(prepared).mapped.label, 'Alice Smith');
  const legacy = {
    ...rule,
    inputs: [{ name: 'firstName', sourcePath: ['identity', 'attributes', 'surname'] }],
  };
  assert.equal(
    evaluateSync(prepareRules({ identity }, [legacy], identity.attributes)).mapped.label,
    'Smith Smith',
  );
});

test('JavaScript receives all current attributes including more than sixteen and later additions', async () => {
  const rule: AttributeMapping = {
    target: 'label',
    missing: 'error',
    transforms: [
      {
        op: 'javascript',
        runtime: 'identitybox-js-v1',
        code: 'function transform(value, inputs) { return inputs.later; }',
      },
    ],
  };
  const attributes = Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['attribute' + i, i]));
  const prepared = prepareRules({}, [rule], {
    ...attributes,
    later: 'New attribute',
    active: false,
    count: 0,
  });
  validatePrepared(prepared);
  const result = await evaluateAsync(prepared, (_step, value, inputs) => {
    assert.equal(value, null);
    assert.equal(Object.keys(inputs).length, 43);
    assert.equal(inputs.active, false);
    assert.equal(inputs.count, 0);
    return inputs.later;
  });
  assert.equal(result.mapped.label, 'New attribute');
});

test('automatic attributes retain payload limits and unsafe-key validation', () => {
  const rule: AttributeMapping = { target: 'label', missing: 'skip', transforms: [] };
  assert.throws(() => prepareRules({}, [rule], { large: 'x'.repeat(256 * 1024) }), /256 KiB/);
  assert.throws(() => prepareRules({}, [rule], JSON.parse('{"__proto__":{}}')), /Unsafe/);
  assert.throws(
    () => validatePrepared(prepareRules({}, [rule], { 'invalid-key': 'x' })),
    /Invalid prepared input/,
  );
});
