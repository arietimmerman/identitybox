import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, renderer, settle, flatten } from './support/vue-host.mjs';
const Editor = await compile('features/identities/components/AttributeSyncTargets.vue');
function nodes(vnode) {
  if (!vnode || typeof vnode !== 'object') return [];
  return [
    vnode,
    ...(vnode.component ? nodes(vnode.component.subTree) : []),
    ...(Array.isArray(vnode.children) ? vnode.children.flatMap(nodes) : []),
  ];
}
const mapping = (target, attribute = 'department', enabled = true) => ({
  target,
  sourcePath: ['identity', 'attributes', attribute],
  transforms: [],
  missing: 'skip',
  enabled,
});
function mount({
  targets = [],
  initialApplicationId,
  initialAccountType,
  initialPath,
  accountTypes = [{ key: 'user', label: 'Users' }],
  rules = [mapping('department'), mapping('division'), mapping('title', 'title', false)],
} = {}) {
  const writes = [],
    previews = [];
  let configuration = {
    version: 9,
    accountSchema: [],
    accountTypes,
    policies: [
      {
        accountType: accountTypes[0].key,
        mappings: rules,
        requiredAttributes: ['title'],
      },
    ],
  };
  let saved = 0;
  const root = element('root');
  const app = renderer.createApp({
    render: () =>
      h(Editor, {
        identityType: 'human',
        attribute: 'department',
        definitions: [{ key: 'department', displayName: 'Department' }],
        targets,
        initialApplicationId,
        initialAccountType,
        initialPath,
        request: async (path, body) => {
          if (path.endsWith('/preview')) {
            previews.push({ path, body });
            return { attributes: { department: 'Finance' } };
          }
          if (body) {
            writes.push({ path, body });
            configuration = {
              ...configuration,
              version: 10,
              policies: [
                {
                  accountType: body.accountType,
                  mappings: body.rules,
                  requiredAttributes: body.requiredAttributes,
                },
              ],
            };
            return configuration;
          }
          if (path.endsWith('/attribute-sync')) return configuration;
          if (path.startsWith('applications?')) return { items: [], total: 0 };
          if (path.startsWith('roles/options')) return { id: 'identity', displayName: 'Person' };
          return { id: 'app', name: 'Directory' };
        },
        onSaved: () => saved++,
      }),
  });
  app.mount(root);
  const find = (predicate) => nodes(app._instance.subTree).find(predicate);
  const button = (label) =>
    flatten(root).find((node) => node.tag === 'button' && node.textContent.includes(label));
  return { app, root, find, button, writes, previews, saved: () => saved };
}

test('targets use the source mapping card, expand in place, and save one target without changing siblings', async () => {
  const rules = [mapping('department'), mapping('division'), mapping('title', 'title', false)];
  const view = mount({
    rules,
    targets: [
      {
        applicationId: 'app',
        applicationName: 'Directory',
        accountType: 'user',
        path: 'department',
        enabled: true,
      },
      {
        applicationId: 'app',
        applicationName: 'Directory',
        accountType: 'user',
        path: 'division',
        enabled: true,
      },
    ],
  });
  try {
    await settle();
    assert.equal(
      view.find((node) => node.type?.__name === 'AttributeSyncTargetEditor'),
      undefined,
    );
    const card = view.find((node) => node.type?.__name === 'AttributeMappingCard');
    assert.ok(card, 'same component used for incoming sources');
    card.props.onToggle();
    await settle();
    assert.ok(view.find((node) => node.type?.__name === 'AttributeMappingSelection'));
    assert.doesNotMatch(view.root.textContent, /Application sync|Edit target|Field mappings/);
    const toggle = view.find((node) => node.type === 'input' && node.props?.role === 'switch');
    toggle.props.onChange({ target: { checked: false } });
    await settle();
    view.button('Save targets').props.onClick();
    await settle();
    assert.equal(view.saved(), 1);
    assert.equal(view.writes[0].body.enabled, undefined);
    assert.deepEqual(view.writes[0].body.rules, [
      { ...rules[0], enabled: false },
      rules[1],
      rules[2],
    ]);
    assert.deepEqual(view.writes[0].body.requiredAttributes, ['title']);
  } finally {
    view.app.unmount();
  }
});

test('disabled target can preview unsaved transformations without saving or enabling sync', async () => {
  const view = mount({
    initialApplicationId: 'app',
    initialAccountType: 'user',
    initialPath: 'department',
    rules: [mapping('department', 'department', false)],
    targets: [
      {
        applicationId: 'app',
        applicationName: 'Directory',
        accountType: 'user',
        path: 'department',
        enabled: false,
      },
    ],
  });
  try {
    await settle();
    const transforms = view.find((node) => node.type?.__name === 'TransformPipeline');
    transforms.props['onUpdate:modelValue']([{ op: 'uppercase' }]);
    await settle();
    view.button('Test with identity').props.onClick();
    await settle();
    const picker = view.find((node) => node.type?.__name === 'IdentitySelector');
    assert.equal(picker.component.props.identityType, 'human');
    picker.props['onUpdate:modelValue']('identity');
    await settle();
    assert.equal(view.button('Run test').props.disabled, false);
    view.button('Run test').props.onClick();
    await settle();
    assert.equal(view.writes.length, 0);
    assert.equal(view.previews[0].body.rules[0].enabled, false);
    assert.deepEqual(view.previews[0].body.rules[0].transforms, [{ op: 'uppercase' }]);
    assert.match(view.root.textContent, /Finance/);
  } finally {
    view.app.unmount();
  }
});

for (const accountType of ['user', 'service']) {
  test(`new target automatically selects sole compatible ${accountType} type`, async () => {
    const view = mount({ accountTypes: [{ key: accountType, label: 'Accounts' }] });
    try {
      view.button('Add application target').props.onClick();
      await settle();
      view
        .find((node) => node.type?.__name === 'AttributeMappingSelection')
        .props['onUpdate:applicationId']('app');
      await settle();
      assert.equal(
        view.find(
          (node) =>
            node.type === 'select' &&
            nodes(node).some(
              (child) => child.type === 'option' && child.props?.value === accountType,
            ),
        ),
        undefined,
      );
      view
        .find((node) => node.type?.__name === 'AttributeMappingSelection')
        .props['onUpdate:path']('costCenter');
      await settle();
      view.button('Save targets').props.onClick();
      await settle();
      assert.equal(view.writes[0].body.accountType, accountType);
      assert.deepEqual(view.writes[0].body.rules.at(-1), mapping('costCenter'));
      assert.equal(view.writes[0].body.enabled, undefined);
    } finally {
      view.app.unmount();
    }
  });
}

test('target removal and conflicting field edits preserve all other mappings', async () => {
  const rules = [
    mapping('division'),
    {
      ...mapping('department'),
      inputs: [{ name: 'title', sourcePath: ['identity', 'attributes', 'title'] }],
    },
    mapping('title', 'title', false),
  ];
  const view = mount({
    rules,
    initialApplicationId: 'app',
    initialAccountType: 'user',
    initialPath: 'department',
    targets: [
      {
        applicationId: 'app',
        applicationName: 'Directory',
        accountType: 'user',
        path: 'department',
        enabled: true,
      },
    ],
  });
  try {
    await settle();
    view
      .find((node) => node.type?.__name === 'AttributeMappingSelection')
      .props['onUpdate:path']('division');
    await settle();
    view.button('Save targets').props.onClick();
    await settle();
    assert.equal(view.writes.length, 0);
    assert.match(view.root.textContent, /already mapped/);
    view.button('Remove target').props.onClick();
    await settle();
    assert.deepEqual(view.writes[0].body.rules, [rules[0], rules[2]]);
    assert.deepEqual(view.writes[0].body.requiredAttributes, ['title']);
  } finally {
    view.app.unmount();
  }
});

test('switching target cards protects the active draft and opens the exact field after discard', async () => {
  const previousWindow = globalThis.window;
  let discard = false;
  globalThis.window = { confirm: () => discard };
  const view = mount({
    targets: [
      {
        applicationId: 'app',
        applicationName: 'Directory',
        accountType: 'user',
        path: 'department',
        enabled: true,
      },
      {
        applicationId: 'app',
        applicationName: 'Directory',
        accountType: 'user',
        path: 'division',
        enabled: true,
      },
    ],
  });
  try {
    await settle();
    let cards = nodes(view.app._instance.subTree).filter(
      (node) => node.type?.__name === 'AttributeMappingCard',
    );
    cards[0].props.onToggle();
    await settle();
    const field = view.find((node) => node.type?.__name === 'AttributeMappingSelection');
    field.props['onUpdate:path']('draftDepartment');
    await settle();
    assert.equal(view.app._instance.subTree.component.exposed.canLeave(), false);
    cards = nodes(view.app._instance.subTree).filter(
      (node) => node.type?.__name === 'AttributeMappingCard',
    );
    cards[1].props.onToggle();
    await settle();
    assert.equal(
      view.find((node) => node.type?.__name === 'AttributeMappingSelection').props.path,
      'draftDepartment',
    );
    discard = true;
    cards[1].props.onToggle();
    await settle();
    assert.equal(
      view.find((node) => node.type?.__name === 'AttributeMappingSelection').props.path,
      'division',
    );
    assert.equal(view.writes.length, 0);
  } finally {
    view.app.unmount();
    globalThis.window = previousWindow;
  }
});

test('collapsed headers expose independent switches and save grouped settings without expanding editors', async () => {
  const rules = [mapping('department'), mapping('division'), mapping('title', 'title', false)];
  const view = mount({
    rules,
    targets: ['department', 'division'].map((path) => ({
      applicationId: 'app',
      applicationName: 'Directory',
      accountType: 'user',
      path,
      enabled: true,
    })),
  });
  try {
    await settle();
    const switches = nodes(view.app._instance.subTree).filter(
      (node) => node.type === 'input' && node.props?.role === 'switch',
    );
    assert.equal(switches.length, 2);
    assert.ok(switches.every((node) => node.props.checked === true));
    assert.doesNotMatch(view.root.textContent, / · user|Sync on|Sync off/);
    assert.ok(switches.every((node) => node.props['aria-label'].includes('Directory')));
    switches[0].props.onChange({ target: { checked: false } });
    switches[1].props.onChange({ target: { checked: false } });
    await settle();
    assert.equal(
      view.find((node) => node.type?.__name === 'AttributeSyncTargetEditor'),
      undefined,
      'toggling does not expand a box',
    );
    assert.equal(view.writes.length, 0, 'switches edit the draft until Save targets');
    view.button('Save targets').props.onClick();
    await settle();
    assert.equal(view.writes.length, 1, 'same-scope switches save together');
    assert.deepEqual(view.writes[0].body.rules, [
      { ...rules[0], enabled: false },
      { ...rules[1], enabled: false },
      rules[2],
    ]);
    assert.deepEqual(view.writes[0].body.requiredAttributes, ['title']);
    assert.equal(view.saved(), 1);
  } finally {
    view.app.unmount();
  }
});

test('new target header sync choice survives selecting an application', async () => {
  const view = mount();
  try {
    view.button('Add application target').props.onClick();
    await settle();
    const toggle = view.find((node) => node.type === 'input' && node.props?.role === 'switch');
    toggle.props.onChange({ target: { checked: false } });
    await settle();
    view
      .find((node) => node.type?.__name === 'AttributeMappingSelection')
      .props['onUpdate:applicationId']('app');
    await settle();
    view
      .find((node) => node.type?.__name === 'AttributeMappingSelection')
      .props['onUpdate:path']('costCenter');
    await settle();
    view.button('Save targets').props.onClick();
    await settle();
    assert.equal(view.writes[0].body.rules.at(-1).enabled, false);
  } finally {
    view.app.unmount();
  }
});

test('saving an expanded field draft and a collapsed sibling switch preserves both edits', async () => {
  const view = mount({
    targets: ['department', 'division'].map((path) => ({
      applicationId: 'app',
      applicationName: 'Directory',
      accountType: 'user',
      path,
      enabled: true,
    })),
  });
  try {
    await settle();
    view.find((node) => node.type?.__name === 'AttributeMappingCard').props.onToggle();
    await settle();
    view
      .find((node) => node.type?.__name === 'AttributeMappingSelection')
      .props['onUpdate:path']('costCenter');
    const switches = nodes(view.app._instance.subTree).filter(
      (node) => node.type === 'input' && node.props?.role === 'switch',
    );
    switches[1].props.onChange({ target: { checked: false } });
    await settle();
    view.button('Save targets').props.onClick();
    await settle();
    assert.equal(view.writes.length, 2);
    assert.equal(
      view.writes[1].body.version,
      10,
      'header changes use the latest version after the field draft is saved',
    );
    assert.deepEqual(view.writes[1].body.rules, [
      mapping('costCenter'),
      mapping('division', 'department', false),
      mapping('title', 'title', false),
    ]);
    assert.equal(view.saved(), 1);
  } finally {
    view.app.unmount();
  }
});
