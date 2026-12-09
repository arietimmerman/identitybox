import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, reactive } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, renderer, flatten, settle } from './support/vue-host.mjs';
const History = await compile('features/access-requests/views/ApprovalHistory.vue');
const record = (n) => ({
  id: 'approval-' + n,
  requestId: 'request-' + n,
  requesterName: 'Requester',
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
      status: 'approved',
      approvals: [
        {
          id: 'approval-' + n,
          status: n % 2 ? 'rejected' : 'approved',
          stepIndex: 1,
          decidedAt: '2026-10-30',
          comment: 'Decision note ' + n,
        },
      ],
    },
  ],
});
async function mount(overrides = {}) {
  const calls = [],
    events = [];
  const props = reactive({
    records: [record(0), record(1)],
    total: 2,
    offset: 0,
    status: '',
    busy: false,
    error: false,
    ...overrides,
  });
  const root = element('root');
  const app = renderer.createApp({
    render: () =>
      h(History, {
        ...props,
        request: async (...args) => {
          calls.push(args);
          return {};
        },
        onPage: (offset) => events.push(['page', offset]),
        onFilter: (status) => events.push(['filter', status]),
        onOpen: (id) => events.push(['open', id]),
        onRefresh: () => events.push(['refresh']),
      }),
  });
  app.mount(root);
  await settle();
  const nodes = () => flatten(root);
  const button = (label) =>
    nodes().find((n) => n.tag === 'button' && n.textContent.trim() === label);
  const click = async (label) => {
    assert.ok(button(label));
    button(label).props.onClick();
    await settle();
  };
  return { root, app, props, calls, events, nodes, button, click };
}
test('history focuses on one recorded decision and remains read-only despite request eligibility', async () => {
  const view = await mount();
  try {
    const detail = () =>
      view.nodes().find((n) => n.props['aria-label'] === 'Selected decision').textContent;
    assert.match(detail(), /Your decision for Person 0/);
    assert.match(detail(), /Decision note 0/);
    assert.match(detail(), /Overall request outcome pending/);
    assert.ok(!view.nodes().some((n) => n.tag === 'textarea'));
    assert.ok(
      !view
        .nodes()
        .some((n) => n.tag === 'button' && /^(Approve|Reject)( |$)/.test(n.textContent.trim())),
    );
    await view.click('Next decision');
    assert.match(detail(), /Your decision for Person 1/);
    assert.match(detail(), /Remove access/);
    assert.match(detail(), /Decision note 1/);
    await view.click('View approval item');
    assert.deepEqual(view.events.at(-1), ['open', 'approval-1']);
    assert.equal(view.calls.length, 0, 'only role inspection should need an extra request');
  } finally {
    view.app.unmount();
  }
});
test('history navigates page boundaries and emits server-side filters with useful loading and empty states', async () => {
  const view = await mount({ records: [record(25)], offset: 25, total: 26 });
  try {
    assert.ok(view.button('Next decision').props.disabled);
    await view.click('Previous decision');
    assert.deepEqual(view.events.at(-1), ['page', 0]);
    view.props.records = Array.from({ length: 25 }, (_, i) => record(i));
    view.props.offset = 0;
    await settle();
    assert.match(
      view.nodes().find((n) => n.props['aria-label'] === 'Selected decision').textContent,
      /Person 24/,
    );
    view
      .nodes()
      .find((n) => n.tag === 'select')
      .props.onChange({ target: { value: 'rejected' } });
    assert.deepEqual(view.events.at(-1), ['filter', 'rejected']);
    view.props.busy = true;
    view.props.records = [];
    await settle();
    assert.match(view.root.textContent, /Loading decision history/);
    view.props.busy = false;
    await settle();
    assert.match(view.root.textContent, /No decisions match/);
  } finally {
    view.app.unmount();
  }
});
