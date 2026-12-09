import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, nextTick } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, renderer, flatten, settle, setTeleportRoot } from './support/vue-host.mjs';

const ObjectHistory = await compile('shared/components/ObjectHistory.vue');
const entry = {
  sequence: '9007199254740993',
  type: 'identities',
  objectId: 'alice',
  label: 'Alice Example',
  operation: 'UPDATE',
  recordedAt: '2026-10-31T12:00:00Z',
  actor: 'user-1',
  actorLabel: 'admin@example.test',
  changedFields: ['department', 'location', 'status', 'manager_id'],
  reason: 'Team transfer',
  impersonatorId: 'original-admin',
  changeSet: '42',
};
const revision = {
  sequence: entry.sequence,
  entity_type: entry.type,
  entity_id: entry.objectId,
  transaction_id: '42',
  actor: entry.actor,
  request_id: 'job-1',
  changes: [
    {
      field: 'attributes.department',
      before: 'Sales',
      after: 'Finance',
      beforePresent: true,
      afterPresent: true,
    },
    { field: 'attributes.location', after: null, beforePresent: false, afterPresent: true },
    { field: 'attributes.oldCode', before: 'legacy', beforePresent: true, afterPresent: false },
  ],
  snapshot: { attributes: { department: 'Finance', location: null } },
};
function mount(revisions, items = [entry]) {
  globalThis.document = { activeElement: null };
  globalThis.location = { pathname: '/tenant/', hash: '#identities/alice?tab=history' };
  const root = element('root');
  setTeleportRoot(root);
  const calls = [];
  const app = renderer.createApp({
    render: () =>
      h(ObjectHistory, {
        embedded: true,
        objectType: 'identities',
        subjectId: 'alice',
        subjectLabel: 'Alice Example',
        request: async (path) => {
          calls.push(path);
          if (path.startsWith('history/events?')) return { items, nextCursor: null };
          return revisions(path);
        },
      }),
  });
  app.mount(root);
  return { root, calls, app };
}
const button = (root, label) =>
  flatten(root).find((n) => n.tag === 'button' && n.textContent.trim() === label);
const dialog = (root) => flatten(root).find((n) => n.tag === 'dialog');

test('history overlays show readable change evidence and close without losing timeline context', async () => {
  const { root, app, calls } = mount(async () => revision);
  try {
    await settle();
    assert.ok(root.textContent.includes('+1 more'));
    assert.ok(root.textContent.includes('admin@example.test'));
    assert.equal(dialog(root).open, undefined);
    await button(root, 'View change').props.onClick();
    await settle();
    assert.equal(dialog(root).open, true);
    for (const text of [
      'Sales',
      'Finance',
      'Added',
      'Removed',
      '(not set)',
      'Empty',
      'Team transfer',
      'original-admin',
    ])
      assert.ok(dialog(root).textContent.includes(text), text);
    const values = flatten(dialog(root))
      .filter((n) => n.tag === 'pre')
      .map((n) => n.textContent);
    for (const text of ['Sales', 'Finance', '(not set)', 'Empty', 'legacy'])
      assert.ok(values.includes(text), text);
    assert.ok(
      flatten(dialog(root)).some(
        (n) => n.tag === 'summary' && n.textContent === 'Technical details',
      ),
    );
    button(root, 'Close').props.onClick();
    await settle();
    assert.equal(dialog(root).open, false);
    assert.equal(calls.filter((p) => p.startsWith('history/events?')).length, 1);
    assert.equal(location.hash, '#identities/alice?tab=history');
  } finally {
    app.unmount();
  }
});

test('history comparisons stay on the same object and clear stale evidence during failures', async () => {
  let fail = false;
  const previous = { ...entry, sequence: '9007199254740992' };
  const { root, app, calls } = mount(async () => {
    if (fail) throw new Error('Comparison unavailable');
    return revision;
  }, [entry, previous, { ...entry, objectId: 'bob', sequence: '9007199254740991' }]);
  try {
    await settle();
    await button(root, 'View change').props.onClick();
    await settle();
    const select = flatten(dialog(root)).find((n) => n.tag === 'select');
    assert.equal(select.options.length, 2);
    select.props['onUpdate:modelValue'](previous.sequence);
    await nextTick();
    fail = true;
    await select.props.onChange();
    await settle();
    assert.ok(calls.at(-1).endsWith('?compare=' + previous.sequence));
    assert.ok(dialog(root).textContent.includes('Comparison unavailable'));
    assert.ok(!dialog(root).textContent.includes('Finance'));
    fail = false;
    await button(root, 'Retry').props.onClick();
    await settle();
    assert.ok(dialog(root).textContent.includes('Finance'));
    assert.ok(dialog(root).textContent.includes('Before shows the selected comparison revision'));
  } finally {
    app.unmount();
  }
});

test('deletion details explain the removed record and never fabricate after values', async () => {
  const { root, app } = mount(
    async () => ({
      ...revision,
      snapshot: null,
      changes: [
        {
          field: 'display_name',
          before: 'Alice Example',
          beforePresent: true,
          afterPresent: false,
        },
      ],
    }),
    [{ ...entry, operation: 'DELETE', changedFields: [] }],
  );
  try {
    await settle();
    await button(root, 'View change').props.onClick();
    await settle();
    assert.ok(dialog(root).textContent.includes('This record was deleted'));
    assert.ok(dialog(root).textContent.includes('Removed'));
    assert.ok(dialog(root).textContent.includes('(not set)'));
  } finally {
    app.unmount();
  }
});
