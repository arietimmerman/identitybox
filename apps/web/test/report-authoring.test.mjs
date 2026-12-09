import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h } from 'vue';
import { compileExports } from './support/compile-vue.mjs';
import { element, renderer, flatten, settle, setTeleportRoot } from './support/vue-host.mjs';
const { Reports } = await compileExports(
  `export { default as Reports } from './features/reports/views/Reports.vue';`,
);
function setup(definition, request) {
  const listeners = new Set();
  globalThis.location = {
    hash: '#reports?' + new URLSearchParams({ query: JSON.stringify(definition) }),
  };
  globalThis.window = {
    addEventListener: (_name, fn) => listeners.add(fn),
    removeEventListener: (_name, fn) => listeners.delete(fn),
  };
  const root = element('root');
  setTeleportRoot(root);
  const app = renderer.createApp({ render: () => h(Reports, { request }) });
  app.mount(root);
  return {
    root,
    app,
    async navigate(def) {
      location.hash = '#reports?' + new URLSearchParams({ query: JSON.stringify(def) });
      for (const fn of listeners) fn();
      await settle();
    },
  };
}
const definition = {
  version: 1,
  dataset: 'identities',
  filter: {
    kind: 'all',
    children: [
      { kind: 'condition', field: 'displayName', op: 'contains', value: 'John' },
      {
        kind: 'not',
        children: [{ kind: 'condition', field: 'status', op: 'eq', value: 'inactive' }],
      },
    ],
  },
  columns: ['displayName'],
  groups: [],
  measures: [],
  order: [],
};
const catalog = {
  identities: {
    label: 'Identities',
    fields: [
      {
        key: 'displayName',
        label: 'Name',
        type: 'string',
        operators: [
          'eq',
          'ne',
          'contains',
          'startsWith',
          'in',
          'empty',
          'notEmpty',
          'isNull',
          'notNull',
        ],
      },
      { key: 'status', label: 'Status', type: 'string', operators: ['eq'] },
    ],
    relations: {},
  },
};
function button(root, label) {
  return flatten(root).find((n) => n.tag === 'button' && n.textContent.trim() === label);
}
test('visual reports preserve imported filters, run them, and retain advanced column and summary editors', async () => {
  const calls = [];
  const view = setup(definition, async (path, body) => {
    calls.push({ path, body: body && JSON.parse(JSON.stringify(body)) });
    if (path === 'reporting/catalog') return catalog;
    if (path === 'reports') return [];
    if (path === 'reporting/validate')
      return { definition: body.definition, expression: 'server-only expression' };
    if (path === 'reporting/query')
      return {
        items: [{ id: 'john', values: { displayName: 'John Doe' } }],
        columns: [{ key: 'displayName', label: 'Name', type: 'string' }],
        total: 1,
        offset: 0,
        limit: 25,
        unit: 'Identities',
        executedAt: new Date().toISOString(),
      };
    return [];
  });
  try {
    await settle();
    assert.equal(button(view.root, 'Expression'), undefined);
    await button(view.root, 'Run search').props.onClick();
    await settle();
    assert.deepEqual(
      calls.find((call) => call.path === 'reporting/query').body.definition,
      definition,
    );
    assert.ok(
      calls
        .filter((call) => call.path === 'reporting/validate')
        .every((call) => !Object.hasOwn(call.body, 'expression')),
    );
    assert.ok(view.root.textContent.includes('John Doe'));
    button(view.root, 'Columns').props.onClick();
    await settle();
    assert.ok(view.root.textContent.includes('Result detail'));
    button(view.root, 'Summarize').props.onClick();
    await settle();
    assert.ok(view.root.textContent.includes('Distinct starting records'));
  } finally {
    view.app.unmount();
  }
});
test('a newer report URL wins when definition validation completes out of order', async () => {
  const pending = [];
  const view = setup(definition, async (path, body) => {
    if (path === 'reporting/catalog') return catalog;
    if (path === 'reports') return [];
    if (path === 'reporting/validate')
      return new Promise((resolve) => pending.push({ body, resolve }));
    return [];
  });
  try {
    await settle();
    const newer = {
      ...definition,
      filter: { kind: 'condition', field: 'displayName', op: 'eq', value: 'Latest' },
    };
    await view.navigate(newer);
    pending[1].resolve({ definition: newer });
    await settle();
    pending[0].resolve({ definition });
    await settle();
    const input = flatten(view.root).find((n) => n.tag === 'input' && n.value === 'Latest');
    assert.ok(input, 'latest filter remains visible after the earlier request completes');
  } finally {
    view.app.unmount();
  }
});
