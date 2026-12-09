import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, renderer, flatten, settle } from './support/vue-host.mjs';
const Queue = await compile('features/access-requests/views/ApprovalQueue.vue');
const record = (n) => ({
  id: 'approval-' + n,
  requestId: 'request-' + n,
  requesterName: 'Requester ' + n,
  createdAt: '2026-10-01',
  status: 'pending',
  canDecide: true,
  comment: 'Business need',
  items: [
    {
      id: 'item-' + n,
      identityName: 'Person ' + n,
      targetName: 'Access ' + n,
      targetId: 'target',
      targetType: 'authorization',
      action: n % 2 ? 'remove' : 'grant',
      status: 'pending',
      approvals: [{ id: 'approval-' + n, stepIndex: 1, status: 'pending' }],
    },
  ],
});
async function mount(rows) {
  const calls = [],
    failures = { save: false, load: false };
  const request = async (path, body, method) => {
    calls.push({ path, body, method });
    if (method === 'POST') {
      if (failures.save) throw new Error('Approval changed');
      rows.splice(
        rows.findIndex((row) => path.includes('/' + row.id + '/')),
        1,
      );
      return {};
    }
    if (failures.load) throw new Error('Load failed');
    const params = new URLSearchParams(path.split('?')[1]),
      offset = Number(params.get('offset'));
    const matching = rows.filter(
      (row) => !params.get('search') || row.items[0].identityName.includes(params.get('search')),
    );
    return {
      items: structuredClone(matching.slice(offset, offset + 25)),
      total: matching.length,
      pending: rows.length,
    };
  };
  const root = element('root'),
    app = renderer.createApp({ render: () => h(Queue, { request }) });
  app.mount(root);
  await settle();
  const nodes = () => flatten(root);
  const button = (label) =>
    nodes().find((n) => n.tag === 'button' && n.textContent.trim() === label);
  const click = async (label) => {
    assert.ok(button(label), label);
    button(label).props.onClick();
    await settle();
  };
  return { root, app, calls, failures, nodes, button, click };
}
test('approval queue distinguishes grants from removals and advances after saving only the selected approval', async () => {
  const view = await mount([record(0), record(1)]);
  try {
    assert.match(view.root.textContent, /Approve granting this access/);
    assert.match(view.root.textContent, /Requested by/);
    await view.click('Approve access & next');
    assert.deepEqual(
      view.calls.find((c) => c.method === 'POST'),
      {
        path: 'access-requests/approvals/approval-0/decision',
        body: { decision: 'approve', comment: '' },
        method: 'POST',
      },
    );
    assert.match(view.root.textContent, /Approve removing this access/);
    assert.match(view.root.textContent, /Further approvals may be needed/);
    await view.click('Approve removal & next');
    assert.equal(
      view.calls.filter((c) => c.method === 'POST').length,
      1,
      'rapid second clicks must not decide the next item',
    );
  } finally {
    view.app.unmount();
  }
});
test('drafts survive navigation and failed saves; rejection requires confirmation', async () => {
  const view = await mount([record(0), record(1)]);
  try {
    const textarea = () => view.nodes().find((n) => n.tag === 'textarea');
    textarea().props['onUpdate:modelValue']('Need owner review');
    await view.click('Next approval');
    await view.click('Previous approval');
    assert.equal(textarea().value, 'Need owner review');
    await view.click('Reject…');
    assert.equal(view.calls.filter((c) => c.method === 'POST').length, 0);
    view.failures.save = true;
    await view.click('Reject & next');
    assert.match(view.root.textContent, /Approval changed/);
    assert.equal(textarea().value, 'Need owner review');
    view.failures.save = false;
    await view.click('Reject & next');
    assert.equal(view.calls.filter((c) => c.method === 'POST').at(-1).body.decision, 'reject');
    assert.match(view.root.textContent, /Person 1/);
  } finally {
    view.app.unmount();
  }
});
test('approval queue pages on the server and resets search to the first page', async () => {
  const view = await mount(Array.from({ length: 26 }, (_, i) => record(i)));
  try {
    await view.click('Next');
    assert.ok(view.calls.at(-1).path.includes('offset=25'));
    view
      .nodes()
      .find((n) => n.props['aria-label'] === 'Search recipients, requesters or access')
      .props['onUpdate:modelValue']('Person 3');
    view
      .nodes()
      .find((n) => n.tag === 'form')
      .props.onSubmit({ preventDefault() {} });
    await settle();
    assert.ok(view.calls.at(-1).path.includes('offset=0'));
    assert.match(view.root.textContent, /Person 3/);
  } finally {
    view.app.unmount();
  }
});
