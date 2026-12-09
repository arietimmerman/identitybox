import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, nextTick } from 'vue';
import { compileExports } from './support/compile-vue.mjs';
import { element, renderer } from './support/vue-host.mjs';
const { default: Production } = await compileExports(
  "export { default } from './features/tenants/views/TenantProduction.vue';",
);
test('embedded version controls load on initial opening and offer only the supplied current version', async () => {
  const calls = [];
  const root = element('root');
  const app = renderer.createApp({
    render: () =>
      h(Production, {
        open: true,
        embedded: true,
        request: async (path) => {
          calls.push(path);
          return path === 'tenant'
            ? { name: 'Example tenant', mode: 'production' }
            : {
                available: true,
                pinned: false,
                line: 'current',
                currentLine: 'current',
                deployment: null,
                lines: [{ id: 'current', label: '2026.11.2', ordinal: 2, release: 'patch' }],
              };
        },
      }),
  });
  app.mount(root);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
  assert.deepEqual(calls.sort(), ['tenant', 'tenant/hosting']);
  assert.match(root.textContent, /Following the latest release/);
  assert.match(root.textContent, /Pin current version/);
  assert.match(root.textContent, /2026.11.2/);
  assert.doesNotMatch(root.textContent, /Brand \/ organization/);
  app.unmount();
});
