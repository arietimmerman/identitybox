import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, reactive } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, flatten, renderer, setTeleportRoot, settle } from './support/vue-host.mjs';
const Selection = await compile('features/identities/components/AttributeMappingSelection.vue');
const Transforms = await compile('shared/components/TransformPipeline.vue');
function nodes(vnode) {
  if (!vnode || typeof vnode !== 'object') return [];
  return [
    vnode,
    ...(vnode.component ? nodes(vnode.component.subTree) : []),
    ...(Array.isArray(vnode.children) ? vnode.children.flatMap(nodes) : []),
  ];
}

test('compact mapping row opens paged application and custom/schema attribute pickers and the full transform editor', async () => {
  const previousDocument = globalThis.document;
  const trigger = {
    focus() {
      this.focused = true;
    },
  };
  globalThis.document = { activeElement: trigger };
  const root = element('root');
  const overlays = element('body');
  setTeleportRoot(overlays);
  const state = reactive({
    applicationId: 'app',
    path: 'department',
    transforms: [{ op: 'trim' }],
  });
  const reads = [];
  const request = async (path) => {
    reads.push(path);
    if (path.startsWith('applications?'))
      return { items: [{ id: 'app', name: 'Directory' }], total: 30 };
    return { id: 'app', name: 'Directory' };
  };
  const app = renderer.createApp({
    render: () =>
      h(
        Selection,
        {
          request,
          applicationId: state.applicationId,
          path: state.path,
          attributeLabel: 'Source account field',
          options: [{ label: 'Department', value: 'department' }],
          'onUpdate:applicationId': (value) => {
            state.applicationId = value;
          },
          'onUpdate:path': (value) => {
            state.path = value;
          },
        },
        {
          transformations: () =>
            h(Transforms, {
              compact: true,
              modelValue: state.transforms,
              'onUpdate:modelValue': (value) => {
                state.transforms = value;
              },
            }),
        },
      ),
  });
  app.mount(root);
  const find = (predicate) => nodes(app._instance.subTree).find(predicate);
  const all = () => [...flatten(root), ...flatten(overlays)];
  const button = (text) =>
    all().find((node) => node.tag === 'button' && node.textContent.includes(text));
  try {
    await settle();
    assert.equal(
      all().filter((node) => node.tag === 'select').length,
      0,
      'no expanded picker controls in the default row',
    );
    assert.match(root.textContent, /Directory/);
    assert.match(root.textContent, /Department/);
    assert.match(root.textContent, /Transformations\s*1/);
    button('Directory').props.onClick();
    await settle();
    assert.equal(find((node) => node.type?.__name === 'AppDialog').props.open, true);
    assert.ok(find((node) => node.type?.__name === 'ApplicationSelector'));
    assert.ok(
      reads.some((path) => /applications\?.*offset=0.*limit=25/.test(path)),
      'application search stays paged',
    );
    flatten(overlays)
      .find(
        (node) => node.tag === 'dialog' && node.open && node.props.class?.includes('app-dialog'),
      )
      .children.flatMap(flatten)
      .find((node) => node.tag === 'button' && node.textContent.trim() === 'Done')
      .props.onClick();
    await settle();
    assert.equal(trigger.focused, true);
    button('Department').props.onClick();
    await settle();
    const field = find((node) => node.type?.__name === 'AccountAttributeField');
    assert.equal(field.props.modelValue, 'department');
    field.props['onUpdate:modelValue']('profile/custom~1field');
    await settle();
    flatten(overlays)
      .find(
        (node) => node.tag === 'dialog' && node.open && node.props.class?.includes('app-dialog'),
      )
      .children.flatMap(flatten)
      .find((node) => node.tag === 'button' && node.textContent.trim() === 'Done')
      .props.onClick();
    await settle();
    assert.equal(state.path, 'profile/custom~1field');
    assert.match(root.textContent, /profile\/custom~1field/);
    button('Transformations').props.onClick();
    await settle();
    const transformDialog = all().find(
      (node) => node.tag === 'dialog' && node.props.class?.includes('transform-dialog'),
    );
    assert.equal(
      transformDialog.open,
      true,
      'compact button opens the existing full transform overlay',
    );
    assert.match(transformDialog.textContent, /Configure transformations/);
    assert.deepEqual(state.transforms, [{ op: 'trim' }]);
  } finally {
    app.unmount();
    globalThis.document = previousDocument;
    setTeleportRoot(element('body'));
  }
});
