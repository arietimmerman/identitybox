import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, reactive, nextTick } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, flatten, renderer, settle } from './support/vue-host.mjs';
const TypeEditor = await compile('features/identities/components/IdentityTypeEditor.vue');
const Identities = await compile('features/identities/views/Identities.vue');
test('human type settings offer manager guidance and remove the owner requirement on category change', async () => {
  const model = reactive({
    value: {
      key: 'robot',
      displayName: 'Robot',
      description: '',
      category: 'workload',
      requireOwner: true,
    },
  });
  const root = element('root');
  const app = renderer.createApp({
    render: () =>
      h(TypeEditor, {
        modelValue: model.value,
        'onUpdate:modelValue': (v) => (model.value = v),
        disabled: false,
        existing: true,
      }),
  });
  app.mount(root);
  try {
    assert.ok(flatten(root).some((n) => n.tag === 'input' && n.props.type === 'checkbox'));
    model.value.category = 'person';
    await nextTick();
    assert.equal(model.value.requireOwner, false);
    assert.ok(!flatten(root).some((n) => n.tag === 'input' && n.props.type === 'checkbox'));
    assert.ok(root.textContent.includes('People have a manager'));
  } finally {
    app.unmount();
  }
});
for (const category of ['person', 'workload']) {
  test(`${category} identity edits only its applicable relationship`, async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const previous = {
      window: globalThis.window,
      location: globalThis.location,
      history: globalThis.history,
    };
    globalThis.history = { replaceState() {} };
    globalThis.window = { addEventListener() {}, removeEventListener() {} };
    globalThis.location = { hash: `#identities/${id}?tab=ownership`, pathname: '/tenant/' };
    const writes = [];
    const root = element('root');
    const app = renderer.createApp({
      render: () =>
        h(Identities, {
          request: async (path, body, method) => {
            if (method === 'PUT') {
              writes.push(body);
              return {};
            }
            if (path === 'identities/options')
              return {
                types: [{ key: 'custom', displayName: 'Custom', category }],
                sources: [],
                applications: [],
              };
            if (path === `identities/${id}`)
              return {
                identityType: { category },
                identity: {
                  id,
                  displayName: 'Example',
                  kind: 'custom',
                  status: 'active',
                  version: 1,
                  managerId: null,
                  ownerIdentityId: null,
                  ownerWorkgroupId: null,
                  attributes: {},
                },
                accounts: [],
                grants: [],
                authorizations: [],
                applications: [],
                definitions: [],
                manager: null,
                provisioningOperations: [],
              };
            return { items: [], total: 0 };
          },
        }),
    });
    try {
      app.mount(root);
      await settle();
      assert.ok(root.textContent.includes(category === 'person' ? 'Save manager' : 'Save owner'));
      if (category === 'person') {
        const tabs = flatten(root).filter(
          (n) => n.tag === 'button' && String(n.props.class).includes('nav-link'),
        );
        assert.ok(!tabs.some((n) => n.textContent.trim() === 'Manager'));
        assert.ok(tabs.some((n) => n.textContent.trim() === 'Profile' && n.props['aria-pressed']));
      }
      assert.ok(!root.textContent.includes(category === 'person' ? 'Save owner' : 'Save manager'));
      const save = flatten(root).find(
        (n) =>
          n.tag === 'button' &&
          n.textContent === (category === 'person' ? 'Save manager' : 'Save owner'),
      );
      await save.props.onClick();
      await settle();
      assert.equal(writes.length, 1);
      assert.equal(Object.hasOwn(writes[0], 'managerId'), category === 'person');
      assert.equal(Object.hasOwn(writes[0], 'ownerIdentityId'), category !== 'person');
    } finally {
      app.unmount();
      globalThis.history = previous.history;
      globalThis.window = previous.window;
      globalThis.location = previous.location;
    }
  });
}
