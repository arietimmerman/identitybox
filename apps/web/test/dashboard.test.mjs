import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, nextTick } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, renderer, flatten, settle } from './support/vue-host.mjs';
const Dashboard = await compile('features/dashboard/views/AdministrationDashboard.vue');
const activity = {
  identitiesAdded: 3,
  identitiesInactivated: 2,
  identitiesActivated: 1,
  identitiesRemoved: 0,
  accountsAdded: 8,
  accountsDisabled: 1,
  accountsActivated: 2,
  accountsRemoved: 4,
  unknownPriorState: 0,
};
const response = (days) => ({
  days,
  asOf: '2026-10-31T12:00:00Z',
  since: '2026-10-24T12:00:00Z',
  previousSince: '2026-10-17T12:00:00Z',
  current: activity,
  previous: { ...activity, accountsAdded: 5 },
  inventory: {
    identities: 100,
    activeIdentities: 90,
    accounts: 200,
    activeAccounts: 180,
    applications: 4,
    roles: 10,
  },
  attention: {
    pendingApprovals: 2,
    overdueReviews: 0,
    failedProvisioning: 1,
    uncorrelatedAccounts: 3,
    accountsForInactiveIdentities: 1,
  },
});
test('dashboard presents inventory separately from recorded activity and supports period changes', async () => {
  const calls = [];
  const root = element('root');
  const app = renderer.createApp({
    render: () =>
      h(Dashboard, {
        request: async (path) => {
          calls.push(path);
          return response(path.endsWith('30') ? 30 : 7);
        },
      }),
  });
  app.mount(root);
  try {
    await settle();
    assert.equal(calls[0], 'administration-dashboard?days=7');
    for (const label of [
      'Current inventory',
      'Identity changes',
      'Account changes',
      'Needs attention',
      'Previous: 5',
      'not proof of target-system provisioning',
    ])
      assert.ok(root.textContent.includes(label), label);
    assert.ok(flatten(root).some((n) => n.props.href === '#history?type=accounts'));
    assert.ok(
      flatten(root).some((n) => n.props.href === '#accounts?correlation=unlinked&status=active'),
    );
    const select = flatten(root).find((n) => n.tag === 'select');
    select.props['onUpdate:modelValue'](30);
    await nextTick();
    select.props.onChange();
    await settle();
    assert.equal(calls.at(-1), 'administration-dashboard?days=30');
    assert.ok(root.textContent.includes('Changes in the last 30 days'));
  } finally {
    app.unmount();
  }
});
test('dashboard reports errors instead of showing misleading zero counts and offers retry', async () => {
  let fail = true;
  const root = element('root');
  const app = renderer.createApp({
    render: () =>
      h(Dashboard, {
        request: async () => {
          if (fail) throw new Error('Unavailable');
          return response(7);
        },
      }),
  });
  app.mount(root);
  try {
    await settle();
    assert.ok(root.textContent.includes('Unavailable'));
    assert.ok(!root.textContent.includes('Current inventory'));
    fail = false;
    flatten(root)
      .find((n) => n.tag === 'button' && n.textContent.trim() === 'Retry')
      .props.onClick();
    await settle();
    assert.ok(root.textContent.includes('Current inventory'));
  } finally {
    app.unmount();
  }
});
