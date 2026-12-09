import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, flatten, renderer, setTeleportRoot, settle } from './support/vue-host.mjs';

const Configuration = await compile('features/identities/views/IdentityConfiguration.vue');
test('the three-step flow is the only attribute navigation and opens sources directly', async () => {
  const attribute = {
    id: 'department',
    key: 'department',
    displayName: 'Department',
    dataType: 'string',
    required: false,
    multiValued: false,
    hidden: false,
    section: null,
    version: 1,
  };
  const root = element('root');
  const app = renderer.createApp({
    render: () =>
      h(Configuration, {
        request: async (path) => {
          if (path === 'identity-configuration/types')
            return [
              {
                key: 'human',
                displayName: 'Human',
                category: 'person',
                requireOwner: false,
                statuses: [],
                version: 1,
              },
            ];
          if (path.endsWith('/attributes')) return [attribute];
          if (path.endsWith('/attribute-flows'))
            return {
              sources: [
                {
                  attribute: 'department',
                  applicationId: 'hr',
                  applicationName: 'HR system',
                  path: 'division',
                },
              ],
              targets: [
                {
                  attributes: ['department'],
                  applicationId: 'directory',
                  applicationName: 'Directory',
                  path: 'department',
                  operation: 'Attribute sync',
                  accountType: 'user',
                  enabled: true,
                },
                {
                  attributes: ['department'],
                  applicationId: 'payroll',
                  applicationName: 'Payroll',
                  path: 'division',
                  operation: 'Create policy',
                  enabled: true,
                },
              ],
            };
          if (path.endsWith('/refresh-plan')) return { rules: [], version: 1 };
          if (path.endsWith('/sources'))
            return {
              sources: [
                { applicationId: 'hr', sourcePath: ['division'], transforms: [], missing: 'skip' },
              ],
              revision: '[1]',
            };
          if (path === 'applications/hr') return { id: 'hr', name: 'HR system' };
          return { items: [], total: 0 };
        },
      }),
  });
  app.mount(root);
  const button = (label) =>
    flatten(root).find((node) => node.tag === 'button' && node.textContent.includes(label));
  try {
    await settle();
    button('Department').props.onClick();
    await settle();
    const navigation = flatten(root).find(
      (node) => node.tag === 'nav' && node.props['aria-label'] === 'Attribute configuration',
    );
    const steps = flatten(navigation).filter((node) => node.tag === 'button');
    assert.equal(steps.length, 3);
    assert.doesNotMatch(root.textContent, /Identity refresh plan|Refresh plan/);
    const typeNavigation = flatten(root).find(
      (node) => node.tag === 'nav' && node.props['aria-label'] === 'Identity configuration',
    );
    assert.equal(flatten(typeNavigation).filter((node) => node.tag === 'button').length, 2);
    assert.equal(steps[0].props['aria-current'], 'step');
    assert.doesNotMatch(root.textContent, /Overview|Where Department comes from|Configure sources/);
    assert.match(root.textContent, /HR system/);
    assert.match(root.textContent, /Save sources/);
    button('3 · Write to applications').props.onClick();
    await settle();
    assert.match(root.textContent, /Directory/);
    assert.match(root.textContent, /Provisioning mappings/);
    assert.match(root.textContent, /Payroll/);
    assert.ok(
      flatten(root).some((node) => node.tag === 'a' && node.props.href === '#applications/payroll'),
    );
    assert.equal(
      flatten(navigation).filter((node) => node.tag === 'button')[2].props['aria-current'],
      'step',
    );
    button('1 · Read from applications').props.onClick();
    await settle();
    assert.match(root.textContent, /Save sources/);
    assert.doesNotMatch(root.textContent, /Require an accountable person or workgroup/);
    button('2 · Identity attribute').props.onClick();
    await settle();
    assert.match(root.textContent, /Save properties/);
    assert.doesNotMatch(root.textContent, /Require an accountable person or workgroup/);
  } finally {
    app.unmount();
  }
});

test('attribute calculations remain editable per attribute without a refresh tab, preserve order and protect drafts', async () => {
  const previousDocument = globalThis.document,
    previousWindow = globalThis.window;
  globalThis.document = { activeElement: null };
  let discard = false;
  globalThis.window = { confirm: () => discard };
  const root = element('root'),
    overlays = element('body');
  setTeleportRoot(overlays);
  const definitions = ['department', 'title'].map((key) => ({
    id: key,
    key,
    displayName: key === 'department' ? 'Department' : 'Title',
    dataType: 'string',
    required: false,
    multiValued: false,
    hidden: false,
    section: null,
    version: 1,
  }));
  const first = {
    target: 'title',
    sourcePath: ['title'],
    missing: 'skip',
    transforms: [{ op: 'lowercase' }],
  };
  const second = {
    target: 'department',
    sourcePath: ['title'],
    missing: 'skip',
    transforms: [{ op: 'uppercase' }],
  };
  const writes = [];
  const app = renderer.createApp({
    render: () =>
      h(Configuration, {
        request: async (path, body) => {
          if (body) {
            writes.push({ path, body });
            return { version: 8 + writes.length };
          }
          if (path === 'identity-configuration/types')
            return [
              { key: 'human', displayName: 'Human', category: 'person', statuses: [], version: 1 },
            ];
          if (path.endsWith('/attributes')) return definitions;
          if (path.endsWith('/attribute-flows')) return { sources: [], targets: [] };
          if (path.endsWith('/refresh-plan')) return { rules: [first, second], version: 8 };
          if (path.endsWith('/sources')) return { sources: [], revision: '[1]' };
          return { items: [], total: 0 };
        },
      }),
  });
  app.mount(root);
  function nodes(vnode) {
    if (!vnode || typeof vnode !== 'object') return [];
    return [
      vnode,
      ...(vnode.component ? nodes(vnode.component.subTree) : []),
      ...(Array.isArray(vnode.children) ? vnode.children.flatMap(nodes) : []),
    ];
  }
  const find = (predicate) => nodes(app._instance.subTree).find(predicate);
  const button = (label) =>
    [...flatten(root), ...flatten(overlays)].find(
      (node) => node.tag === 'button' && node.textContent.includes(label),
    );
  try {
    await settle();
    button('Department').props.onClick();
    await settle();
    button('2 · Identity attribute').props.onClick();
    await settle();
    button('Calculated value').props.onClick();
    await settle();
    const calculationDialog = find((node) => node.type?.__name === 'AppDialog' && node.props.open);
    assert.equal(calculationDialog.props.title, 'Calculated value · Department');
    assert.equal(
      flatten(overlays).some((node) => node.tag === 'a' && node.props.href === '#tasks'),
      true,
    );
    const transform = find((node) => node.type?.__name === 'TransformPipeline');
    assert.deepEqual(
      transform.props.modelValue,
      second.transforms,
      'only the selected attribute calculation is shown',
    );
    transform.props['onUpdate:modelValue']([{ op: 'trim' }]);
    await settle();
    button('Save calculation').props.onClick();
    await settle();
    assert.deepEqual(writes[0], {
      path: 'identity-configuration/types/human/refresh-plan',
      body: { version: 8, rules: [first, { ...second, transforms: [{ op: 'trim' }] }] },
    });
    button('Remove calculation').props.onClick();
    await settle();
    button('Save calculation').props.onClick();
    await settle();
    assert.deepEqual(writes[1].body, { version: 9, rules: [first] });
    button('Add calculation').props.onClick();
    await settle();
    calculationDialog.props.onClose();
    await settle();
    const close = flatten(root).find(
      (node) => node.tag === 'button' && node.props['aria-label'] === 'Close attribute editor',
    );
    close.props.onClick();
    await settle();
    assert.ok(
      button('Save properties'),
      'unsaved calculation blocks leaving the attribute when discard is declined',
    );
    discard = true;
    close.props.onClick();
    await settle();
    button('Department').props.onClick();
    await settle();
    button('2 · Identity attribute').props.onClick();
    await settle();
    button('Calculated value').props.onClick();
    await settle();
    assert.ok(button('Add calculation'), 'discard restores the last saved rules');
    assert.equal(
      writes.length,
      2,
      'no jobs or configuration changes are sent while discarding a draft',
    );
  } finally {
    app.unmount();
    setTeleportRoot(element('body'));
    globalThis.document = previousDocument;
    globalThis.window = previousWindow;
  }
});
