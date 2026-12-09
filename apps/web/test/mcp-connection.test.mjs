import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, reactive } from 'vue';
import { compileExports } from './support/compile-vue.mjs';
import { element, renderer, flatten, settle } from './support/vue-host.mjs';
const { default: Connection } = await compileExports(
  "export { default } from './features/security/views/McpConnection.vue';",
  {
    '/AppDialog.vue':
      "import { h } from 'vue'; export default { props: ['open'], render() { return this.open ? h('section', [this.$slots.default?.()]) : null; } }",
  },
);
test('all-user MCP connection dialog loads canonical URL on demand and disconnects own clients', async () => {
  const state = reactive({ open: false });
  const calls = [];
  const root = element('root');
  const request = async (path, body, method) => {
    calls.push({ path, method });
    if (path === 'tenant/mcp') return { url: 'https://identity.example/mcp/tenant-a' };
    if (path.startsWith('tenant/mcp/connections?'))
      return {
        items: [{ id: 'client-a', name: 'My assistant', expiresAt: '2026-11-01T10:00:00Z' }],
        total: 1,
      };
    return { disconnected: true };
  };
  const app = renderer.createApp({ render: () => h(Connection, { request, open: state.open }) });
  app.mount(root);
  try {
    assert.equal(calls.length, 0);
    state.open = true;
    await settle();
    const urls = flatten(root)
      .filter((n) => n.tag === 'input')
      .map((n) => n.props.value);
    assert.deepEqual(urls, [
      'https://identity.example/mcp/tenant-a',
      'https://identity.example/mcp',
    ]);
    assert.ok(root.textContent.includes('registration happens automatically'));
    assert.ok(root.textContent.includes('My assistant'));
    await flatten(root)
      .find((n) => n.tag === 'button' && n.textContent.trim() === 'Disconnect')
      .props.onClick();
    assert.ok(
      calls.some((c) => c.path === 'tenant/mcp/connections/client-a' && c.method === 'DELETE'),
    );
  } finally {
    app.unmount();
  }
});
