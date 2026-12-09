import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
const output = await build({
  entryPoints: ['src/features/access-requests/insight.ts', 'src/shared/query-model.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  outdir: 'unused',
});
const modules = await Promise.all(
  output.outputFiles.map(
    (f) => import('data:text/javascript;base64,' + Buffer.from(f.text).toString('base64')),
  ),
);
const { stepState } = modules.find((m) => m.stepState);
const { initial } = modules.find((m) => m.initial);
test('workflow progress distinguishes future steps, completed notifications and terminal outcomes', () => {
  assert.equal(stepState({ currentStep: 1, status: 'pending' }, 0), 'Completed');
  assert.equal(stepState({ currentStep: 1, status: 'pending' }, 1), 'In progress');
  assert.equal(stepState({ currentStep: 1, status: 'pending' }, 2), 'Upcoming');
  for (const status of ['rejected', 'cancelled']) {
    assert.equal(stepState({ currentStep: 1, status }, 1), status);
    assert.equal(stepState({ currentStep: 1, status }, 2), 'Not reached');
  }
  assert.equal(stepState({ currentStep: 3, status: 'approved' }, 2), 'Completed');
});
test('new report datasets initialize with valid operational columns', () => {
  assert.deepEqual(initial('accessRequests').columns, [
    'id',
    'createdAt',
    'requesterName',
    'action',
    'status',
    'items.count',
  ]);
  assert.ok(initial('requestItems').columns.includes('recipientName'));
  assert.ok(initial('approvals').columns.includes('decidedAt'));
});
