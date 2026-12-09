import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, renderer, settle } from './support/vue-host.mjs';

const TenantManager = await compile('features/tenants/views/TenantManager.vue');
function nodes(node) {
  if (!node || typeof node !== 'object') return [];
  return [
    node,
    ...(node.component ? nodes(node.component.subTree) : []),
    ...(Array.isArray(node.children) ? node.children.flatMap(nodes) : []),
  ];
}

test('manager demo option is available after login, sends selection, and prevents duplicate creates', async () => {
  const originals = Object.fromEntries(
    ['fetch', 'sessionStorage', 'location'].map((key) => [key, globalThis[key]]),
  );
  let resolveCreate;
  const created = [];
  globalThis.sessionStorage = {
    getItem: (key) => (key === 'identitybox.manager-token' ? 'manager-session' : null),
    removeItem() {},
  };
  globalThis.location = { hash: '', pathname: '/' };
  globalThis.fetch = async (path, options) => {
    let data = [];
    if (path.endsWith('/session')) data = { email: 'owner@example.test' };
    if (path.endsWith('/tenants') && options.method === 'POST') {
      created.push(JSON.parse(options.body));
      await new Promise((resolve) => {
        resolveCreate = resolve;
      });
      data = { id: 'demo', name: 'Demo company' };
    }
    return { ok: true, json: async () => data };
  };
  const app = renderer.createApp({ render: () => h(TenantManager) });
  try {
    app.mount(element('root'));
    await settle();
    const find = (predicate) => nodes(app._instance.subTree).find(predicate);
    const name = find((node) => node.props?.id === 'tenant-name');
    const demo = find((node) => node.props?.id === 'tenant-demo');
    assert.ok(demo);
    name.props['onUpdate:modelValue']('Demo company');
    demo.props['onUpdate:modelValue'](true);
    const form = find((node) => node.type === 'form');
    const submit = () => form.props.onSubmit({ preventDefault() {} });
    const pending = submit();
    await settle();
    await submit();
    assert.deepEqual(created, [{ name: 'Demo company', demo: true }]);
    assert.equal(find((node) => node.props?.id === 'tenant-demo').props.disabled, true);
    resolveCreate();
    await pending;
    await settle();
    assert.equal(find((node) => node.props?.id === 'tenant-demo').dirs[0].value, false);
    assert.match(app._container.textContent, /Demo company is ready to open/);
  } finally {
    app.unmount();
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

for (const developmentLogin of [false, true]) {
  test(`manager email form uses ${developmentLogin ? 'direct development access' : 'magic links'}`, async () => {
    const originals = Object.fromEntries(
      ['fetch', 'sessionStorage', 'location'].map((key) => [key, globalThis[key]]),
    );
    const storage = new Map();
    const requests = [];
    globalThis.sessionStorage = {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
    };
    globalThis.location = { hash: '', pathname: '/' };
    globalThis.fetch = async (path, options) => {
      requests.push({ path, body: options.body && JSON.parse(options.body) });
      let data = [];
      if (path.endsWith('/options')) data = { developmentLogin };
      if (path.endsWith('/development-login')) data = { token: 'dev-session' };
      if (path.endsWith('/magic-link')) data = { message: 'Check your email.' };
      if (path.endsWith('/session')) data = { email: 'owner@example.test' };
      return { ok: true, json: async () => data };
    };
    const app = renderer.createApp({ render: () => h(TenantManager) });
    try {
      app.mount(element('root'));
      await settle();
      const find = (predicate) => nodes(app._instance.subTree).find(predicate);
      assert.equal(app._container.textContent.includes('Log in for development'), developmentLogin);
      find((node) => node.props?.id === 'manager-email').props['onUpdate:modelValue'](
        'owner@example.test',
      );
      await find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
      await settle();
      const login = requests.find((request) =>
        request.path.endsWith(developmentLogin ? '/development-login' : '/magic-link'),
      );
      assert.deepEqual(login.body, { email: 'owner@example.test' });
      if (developmentLogin) {
        assert.equal(storage.get('identitybox.manager-token'), 'dev-session');
        assert.match(app._container.textContent, /Signed in as owner@example.test/);
        assert.ok(!requests.some((request) => request.path.endsWith('/magic-link')));
      } else {
        assert.equal(storage.size, 0);
        assert.match(app._container.textContent, /Check your email/);
        assert.ok(!requests.some((request) => request.path.endsWith('/development-login')));
      }
    } finally {
      app.unmount();
      for (const [key, value] of Object.entries(originals)) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
      }
    }
  });
}

for (const choice of ['fork', 'fresh'])
  test(`demo visitors can choose a ${choice} tenant after login`, async () => {
    const originals = Object.fromEntries(
      ['fetch', 'sessionStorage', 'location'].map((key) => [key, globalThis[key]]),
    );
    const demoId = '10000000-0000-4000-8000-000000000001';
    const storage = new Map([
      ['identitybox.manager-token', 'manager-session'],
      [
        'identitybox.demo-intent',
        JSON.stringify({
          tenantId: demoId,
          name: 'Public demo',
          hash: '#accounts',
          expiresAt: Date.now() + 60000,
        }),
      ],
    ]);
    const writes = [];
    globalThis.sessionStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    };
    globalThis.location = { hash: '', pathname: '/' };
    globalThis.fetch = async (path, options) => {
      let data = [];
      if (path.endsWith('/session')) data = { email: 'visitor@example.test' };
      if (options.method === 'POST') {
        writes.push({ path, body: JSON.parse(options.body) });
        data = { id: 'new-tenant', name: 'My workspace' };
      }
      return { ok: true, json: async () => data };
    };
    const app = renderer.createApp({ render: () => h(TenantManager) });
    try {
      app.mount(element('root'));
      await settle();
      const find = (predicate) => nodes(app._instance.subTree).find(predicate);
      assert.match(app._container.textContent, /How would you like to start/);
      find((n) => n.type === 'input' && n.props?.value === choice).props['onUpdate:modelValue'](
        choice,
      );
      find((n) => n.props?.id === 'tenant-name').props['onUpdate:modelValue']('My workspace');
      await find((n) => n.type === 'form').props.onSubmit({ preventDefault() {} });
      await settle();
      assert.equal(writes.length, 1);
      assert.equal(
        writes[0].path,
        choice === 'fork' ? `/auth/manager/demos/${demoId}/fork` : '/auth/manager/tenants',
      );
      assert.equal(writes[0].body.name, 'My workspace');
      if (choice === 'fresh') assert.equal(writes[0].body.demo, false);
      else assert.match(writes[0].body.idempotencyKey, /^[0-9a-f-]{36}$/);
    } finally {
      app.unmount();
      for (const [key, value] of Object.entries(originals)) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
      }
    }
  });
