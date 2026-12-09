import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h } from 'vue';
import { compileExports } from './support/compile-vue.mjs';
import { element, renderer, flatten, settle } from './support/vue-host.mjs';
const { default: RoleDetails } = await compileExports(
  "export { default } from './features/access-requests/components/ApprovalRoleDetails.vue';",
  {
    '/AppDialog.vue':
      "import { h } from 'vue'; export default { props: ['open'], render() { return this.open ? h('section', [this.$slots.default?.(), this.$slots.footer?.()]) : null; } }",
  },
);
test('role overlay loads on demand, pages scoped contents, and closes without navigation', async () => {
  const calls = [];
  const root = element('root');
  const app = renderer.createApp({
    render: () =>
      h(RoleDetails, {
        approvalId: 'approval-a',
        request: async (path) => {
          calls.push(path);
          return {
            role: {
              name: 'Finance role',
              status: 'active',
              kind: 'business',
              description: 'Review invoices',
              ownerName: 'Finance owner',
            },
            items: [
              {
                id: 'item',
                type: 'entitlement',
                name: 'Invoice review',
                status: 'active',
                applicationName: 'Accounting app',
                includedVia: 'Nested role',
              },
            ],
            total: 26,
            offset: path.includes('offset=25') ? 25 : 0,
            limit: 25,
          };
        },
      }),
  });
  const button = (label) =>
    flatten(root).find((n) => n.tag === 'button' && n.textContent.trim() === label);
  app.mount(root);
  try {
    assert.equal(calls.length, 0);
    button('View role details').props.onClick();
    await settle();
    assert.match(calls[0], /^access-requests\/approvals\/approval-a\/role\?/);
    for (const text of [
      'Finance role',
      'Finance owner',
      'Accounting app',
      'Nested role',
      'Current role contents',
    ])
      assert.ok(root.textContent.includes(text));
    button('Next').props.onClick();
    await settle();
    assert.ok(calls.at(-1).includes('offset=25'));
    button('Back to approval').props.onClick();
    await settle();
    assert.ok(!root.textContent.includes('Accounting app'));
  } finally {
    app.unmount();
  }
});
