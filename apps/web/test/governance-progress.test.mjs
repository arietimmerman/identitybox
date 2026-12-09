import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, reactive, nextTick } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, renderer, flatten } from './support/vue-host.mjs';
const Progress = await compile('features/dashboard/components/GovernanceProgress.vue');
const sample = (capturedAt, uncorrelatedAccounts, roleExplained, observedMemberships = 100) => ({
  capturedAt,
  metrics: {
    uncorrelatedAccounts,
    roleExplained,
    observedMemberships,
    totalAccounts: 120,
    directOnly: 10,
    unexplained: 5,
    uncorrelatedMemberships: 5,
    desiredTargets: 100,
    desiredObserved: roleExplained + 10,
    roleDesired: 90,
    roleDesiredNotObserved: 10,
  },
});
test('progress distinguishes improving correlation, assignment coverage, unknown history and no observed access', async () => {
  const before = sample('2026-10-24T12:00:00Z', 30, 60);
  before.metrics.demoScenario = true;
  const after = sample('2026-10-31T12:00:00Z', 20, 80);
  const summary = reactive({
    latest: after,
    baseline: before,
    history: [before, after],
    collection: null,
  });
  const root = element('root');
  const app = renderer.createApp({
    render: () => h(Progress, { summary, asOf: '2026-10-31T12:01:00Z' }),
  });
  app.mount(root);
  try {
    assert.ok(root.textContent.includes('10 fewer — improving'));
    assert.ok(root.textContent.includes('20.0 percentage points higher — improving'));
    assert.ok(root.textContent.includes('Observed access explained by assignments'));
    assert.ok(root.textContent.includes('90 of 100 observed account–entitlement memberships'));
    assert.ok(root.textContent.includes('90.0%'));
    assert.ok(root.textContent.includes('90 of 100 desired entitlement targets observed'));
    assert.ok(root.textContent.includes('Demo scenario'));
    // History exposes fulfillment alongside assignment coverage.
    assert.ok(root.textContent.includes('70.0%'));
    assert.ok(root.textContent.includes('Direct entitlement assignments only'));
    assert.ok(flatten(root).some((n) => n.props.href === '#accounts?correlation=unlinked'));
    summary.latest.metrics.directOnly = 20;
    await nextTick();
    assert.ok(root.textContent.includes('100.0%'));
    assert.ok(root.textContent.includes('30.0 percentage points higher'));
    summary.latest = sample('2026-10-31T12:00:00Z', 40, 0, 0);
    await nextTick();
    assert.ok(root.textContent.includes('10 more — needs attention'));
    assert.ok(root.textContent.includes('No observed access'));
    assert.ok(!root.textContent.includes('percentage points higher'));
    summary.latest.metrics.desiredTargets = 0;
    summary.latest.metrics.desiredObserved = 0;
    await nextTick();
    assert.ok(root.textContent.includes('No desired access'));
    delete summary.latest.metrics.desiredTargets;
    delete summary.latest.metrics.desiredObserved;
    await nextTick();
    assert.ok(root.textContent.includes('Available after the next metric collection'));
    summary.latest = null;
    await nextTick();
    assert.ok(root.textContent.includes('Waiting for the first metric collection'));
  } finally {
    app.unmount();
  }
});
