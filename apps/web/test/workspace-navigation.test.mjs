import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, reactive, nextTick } from 'vue';
import { compileExports } from './support/compile-vue.mjs';
import { element, renderer, flatten } from './support/vue-host.mjs';
const { Menu, navigation, resolveSection } = await compileExports(
  `export { default as Menu } from './app/WorkspaceNavigation.vue'; export { navigation, resolveSection } from './app/navigation';`,
);

test('navigation preserves unique routes and groups domain configuration with its workflow', () => {
  assert.equal(new Set(navigation.map((item) => item.hash)).size, navigation.length);
  for (const item of navigation) {
    assert.equal(resolveSection(`#${item.hash}/record?offset=25`), item.id);
  }
  const group = (id) => navigation.find((item) => item.id === id).group;
  assert.equal(group('identities'), group('directory'));
  assert.equal(group('access-request-admin'), group('request-insight'));
  assert.notEqual(group('internal-access'), group('roles'));
  assert.deepEqual(
    [...new Set(navigation.filter((item) => item.area === 'admin').map((item) => item.group))],
    [
      'Overview',
      'Identity management',
      'Applications & access',
      'Requests & fulfillment',
      'Governance',
      'Operations & audit',
      'Security & integrations',
    ],
  );
});

test('admin menu reveals the active group and search matches, while personal work stays separate', async () => {
  const props = reactive({ area: 'admin', section: 'roles' });
  const root = element('root');
  const app = renderer.createApp({ render: () => h(Menu, props) });
  app.mount(root);
  const nodes = () => flatten(root);
  const button = (name) => nodes().find((n) => n.tag === 'button' && n.textContent.includes(name));
  try {
    assert.equal(button('Applications & access').props['aria-expanded'], true);
    assert.equal(button('Security & integrations').props['aria-expanded'], false);
    button('Security & integrations').props.onClick();
    await nextTick();
    assert.equal(button('Security & integrations').props['aria-expanded'], true);
    const input = nodes().find((n) => n.tag === 'input');
    input.props['onUpdate:modelValue']('OAuth');
    await nextTick();
    const links = nodes().filter((n) => n.tag === 'a');
    assert.deepEqual(
      links.map((n) => n.props.href),
      ['#oauth-clients'],
    );
    input.props['onUpdate:modelValue']('no-such-page');
    await nextTick();
    assert.ok(root.textContent.includes('No matching pages'));
    props.section = 'campaigns';
    await nextTick();
    assert.equal(button('Governance').props['aria-expanded'], true);
    assert.ok(
      nodes().some(
        (n) => n.props['aria-current'] === 'page' && n.props.href === '#certification-campaigns',
      ),
    );
    props.area = 'work';
    props.section = 'access-approvals';
    await nextTick();
    assert.ok(!nodes().some((n) => n.tag === 'input'));
    assert.ok(!nodes().some((n) => n.props.href === '#roles'));
    assert.ok(nodes().some((n) => n.props.href === '#access-approvals'));
  } finally {
    app.unmount();
  }
});
