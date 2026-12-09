import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { validateDutyPolicy } from '../../src/modules/segregation-of-duties/segregation-of-duties.policy';
import { DutyPolicyBody } from '../../src/modules/segregation-of-duties/segregation-of-duties.dto';
import { SegregationOfDuties } from '../../src/modules/segregation-of-duties/segregation-of-duties.service';

test('duty groups require distinct, valid roles or entitlements on both sides', () => {
  const body: DutyPolicyBody = {
    name: 'Payments',
    description: '',
    active: true,
    left: [{ targetType: 'role', targetId: randomUUID() }],
    right: [{ targetType: 'authorization', targetId: randomUUID() }],
  };
  assert.doesNotThrow(() => validateDutyPolicy(body));
  assert.throws(() => validateDutyPolicy({ ...body, left: [] }));
  assert.throws(() => validateDutyPolicy({ ...body, right: body.left }));
  assert.throws(() => validateDutyPolicy({ ...body, left: [...body.left, ...body.left] }));
  assert.throws(() =>
    validateDutyPolicy({ ...body, left: [{ targetType: 'role', targetId: 'not-an-id' }] }),
  );
  assert.throws(() =>
    validateDutyPolicy({
      ...body,
      left: Array.from({ length: 101 }, () => ({ targetType: 'role', targetId: randomUUID() })),
    }),
  );
});

test('request checks acquire subject lock before evaluation and expose a useful policy conflict', async () => {
  const calls: string[] = [];
  const manager = {
    query: async (sql: string) => {
      calls.push(sql);
      return [];
    },
  };
  const service = new SegregationOfDuties({} as any, {} as any);
  service.evaluate = async (_m, _t, ids, targets, pending) => {
    assert.match(calls[0], /FOR UPDATE/);
    assert.equal(pending, true);
    assert.equal(ids.length, 1);
    assert.equal(targets?.length, 1);
    return [
      {
        identity_id: ids[0],
        policy_id: randomUUID(),
        policy_name: 'Supplier payments',
        evidence: [],
      },
    ];
  };
  await assert.rejects(
    service.assertRequest(manager as any, randomUUID(), randomUUID(), [
      { targetType: 'role', targetId: randomUUID() },
    ]),
    /Supplier payments/,
  );
});
