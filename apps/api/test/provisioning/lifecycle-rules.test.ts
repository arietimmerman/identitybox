import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateLifecyclePolicy } from '../../src/modules/provisioning/provisioning.policy';
const rule = { toStatus: 'inactive', action: 'disable' };
const scope = { identityType: 'human', accountType: 'user', enabled: true };
test('explicit lifecycle rules permit disjoint transitions and empty rules', () => {
  validateLifecyclePolicy({
    ...scope,
    rules: [
      { ...rule, fromStatus: 'active' },
      { ...rule, fromStatus: 'archived', action: 'delete' },
    ],
  });
  validateLifecyclePolicy({ ...scope, rules: [] });
});
test('lifecycle rules reject overlap, invalid actions, per-rule account types and legacy defaults', () => {
  for (const rules of [
    [rule, rule],
    [rule, { ...rule, fromStatus: 'active' }],
    [{ ...rule, fromStatus: 'active' }, rule],
    [{ ...rule, fromStatus: 'inactive' }],
    [{ ...rule, action: 'create' }],
    [{ ...rule, accountType: 'service' }],
    [null],
  ])
    assert.throws(() => validateLifecyclePolicy({ ...scope, rules }));
  assert.throws(() => validateLifecyclePolicy({ ...scope, statusActions: { active: 'enable' } }));
});
