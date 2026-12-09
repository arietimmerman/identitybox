import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, nextTick } from 'vue';
import { compileExports } from './support/compile-vue.mjs';
import { element, renderer, flatten } from './support/vue-host.mjs';
const { default: Access } = await compileExports(
  "export { default } from './features/identities/components/IdentityAccess.vue';",
  {
    '/AppDialog.vue':
      "import { h } from 'vue'; export default { props: ['open'], render() { return this.open ? h('section', this.$slots.default?.()) : null; } }",
  },
);
async function showRoles(root) {
  flatten(root)
    .find((n) => n.tag === 'button' && n.textContent.trim().startsWith('Roles'))
    .props.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
}
test('ineffective assignments remain visible without misleading coverage and support attention filtering', async () => {
  const urls = [];
  const root = element('root');
  const app = renderer.createApp({
    render: () =>
      h(Access, {
        identityId: 'subject',
        request: async (url) => {
          urls.push(url);
          return {
            summary: { desired: 0, observed: 0, missing: 0, unassigned: 0, roles: 1 },
            total: 1,
            items: url.includes('view=roles')
              ? [
                  {
                    id: 'assignment',
                    roleId: 'role',
                    name: 'Restricted role',
                    source: 'manual',
                    reason: null,
                    validFrom: '2026-01-01',
                    validUntil: null,
                    total: 0,
                    observed: 0,
                    effective: false,
                    ineffectiveReason: 'identity_type_ineligible',
                  },
                ]
              : [],
          };
        },
      }),
  });
  app.mount(root);
  try {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
    await showRoles(root);
    assert.ok(root.textContent.includes('Restricted role'));
    assert.ok(root.textContent.includes('Identity type is not eligible'));
    assert.ok(!root.textContent.includes('0 / 0 observed'));
    assert.ok(!root.textContent.includes('All related authorizations observed'));
    assert.ok(!flatten(root).some((n) => n.tag === 'progress'));
    const select = flatten(root).find((n) => n.tag === 'select');
    select.props['onUpdate:modelValue']('attention');
    await nextTick();
    await select.props.onChange();
    await nextTick();
    assert.ok(urls.some((url) => url.includes('state=attention')));
  } finally {
    app.unmount();
  }
});

test('effective assignments retain observed coverage and role drilldown', async () => {
  const calls = [];
  const root = element('root');
  const app = renderer.createApp({
    render: () =>
      h(Access, {
        identityId: 'subject',
        request: async (url) => {
          calls.push(url);
          return {
            summary: { desired: 2, observed: 1, missing: 1, unassigned: 0, roles: 1 },
            total: 1,
            items: url.includes('view=roles')
              ? [
                  {
                    id: 'assignment',
                    roleId: 'role',
                    name: 'Effective role',
                    source: 'manual',
                    reason: null,
                    validFrom: '2026-01-01',
                    validUntil: null,
                    total: 2,
                    observed: 1,
                    effective: true,
                    ineffectiveReason: null,
                  },
                ]
              : [],
          };
        },
      }),
  });
  app.mount(root);
  try {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
    await showRoles(root);
    assert.ok(!root.textContent.includes('Not effective'));
    assert.ok(root.textContent.includes('1 of 2'));
    const drill = flatten(root).find((n) => n.tag === 'button' && n.textContent.includes('1 of 2'));
    drill.props.onClick();
    await nextTick();
    assert.ok(calls.some((url) => url.includes('view=access') && url.includes('roleId=role')));
  } finally {
    app.unmount();
  }
});

test('entitlements show explicit states and every independent desired assignment in one panel', async () => {
  const root = element('root');
  const calls = [];
  const reasons = [
    { id: 'a', type: 'role', roleId: 'sales', name: 'Sales team', source: 'assignment-rule' },
    { id: 'b', type: 'role', roleId: 'manager', name: 'Regional manager', source: 'manual' },
    { id: 'c', type: 'authorization', roleId: null, name: 'Direct assignment', source: 'request' },
  ].map((reason) => ({ ...reason, validFrom: '2026-01-01', validUntil: null, reason: null }));
  const app = renderer.createApp({
    render: () =>
      h(Access, {
        identityId: 'subject',
        request: async (url) => {
          calls.push(url);
          return {
            summary: { desired: 1, observed: 1, missing: 0, unassigned: 1, roles: 2 },
            total: 2,
            items: [
              {
                id: 'sales',
                name: 'Sales user',
                application: 'CRM',
                authorizationStatus: 'active',
                desired: true,
                active: 1,
                observedAt: '2026-11-17',
                state: 'observed',
                reasons,
                accounts: [
                  {
                    username: 'john',
                    status: 'active',
                    observedAt: '2026-11-17',
                    source: 'aggregation',
                  },
                ],
                provisioning: null,
              },
              {
                id: 'admin',
                name: 'Administrator',
                application: 'CRM',
                authorizationStatus: 'active',
                desired: false,
                active: 1,
                state: 'unassigned',
                reasons: [],
                accounts: [
                  { username: 'john', status: 'active', observedAt: null, source: 'aggregation' },
                ],
                provisioning: null,
              },
            ],
          };
        },
      }),
  });
  app.mount(root);
  try {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
    assert.ok(calls[0].includes('view=access'));
    assert.ok(root.textContent.includes('3 reasons'));
    assert.ok(root.textContent.includes('Outside desired access'));
    assert.ok(root.textContent.includes('No effective assignment'));
    assert.equal(
      flatten(root).filter((n) => n.tag === 'button' && n.textContent === 'Sales user').length,
      1,
    );
    flatten(root)
      .find((n) => n.tag === 'button' && n.textContent.includes('3 reasons'))
      .props.onClick();
    await nextTick();
    for (const name of ['Sales team', 'Regional manager', 'Direct assignment'])
      assert.ok(root.textContent.includes(name));
    assert.ok(
      root.textContent.includes(
        'Removing one assignment does not remove access required by another',
      ),
    );
    const stateFilter = flatten(root).find((n) => n.tag === 'select');
    stateFilter.props['onUpdate:modelValue']('attention');
    await nextTick();
    stateFilter.props.onChange();
    await nextTick();
    assert.ok(calls.at(-1).includes('state=attention'));
    assert.ok(!root.textContent.includes('Removing one assignment'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
    const previousLocation = globalThis.location;
    globalThis.location = { hash: '' };
    try {
      const checkbox = flatten(root).find(
        (n) => n.tag === 'input' && n.props['aria-label'] === 'Select Sales user for removal',
      );
      checkbox.props.onChange({ target: { checked: true } });
      await nextTick();
      flatten(root)
        .find((n) => n.tag === 'button' && n.textContent === 'Request removal')
        .props.onClick();
      const draft = new URLSearchParams(globalThis.location.hash.split('?')[1]);
      assert.equal(draft.get('identityId'), 'subject');
      assert.equal(draft.get('action'), 'remove');
      assert.equal(draft.get('assignments'), 'c'); // Direct assignment only; role grants stay independent.
    } finally {
      globalThis.location = previousLocation;
    }
  } finally {
    app.unmount();
  }
});
