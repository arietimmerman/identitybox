import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, renderer, flatten, settle } from './support/vue-host.mjs';
const Fulfillment = await compile('features/fulfillment/views/Fulfillment.vue');
const originals = {
  location: globalThis.location,
  history: globalThis.history,
  window: globalThis.window,
};
after(() => {
  for (const [key, value] of Object.entries(originals)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
});
function operation(n, fulfillment = 'manual') {
  return {
    id: 'operation-' + n,
    identity_id: 'person-' + n,
    identity_name: 'Person ' + n,
    application_id: 'app',
    application_name: 'Payroll',
    account_type: 'user',
    request_action: 'remove',
    access_name: 'Finance',
    access_count: 2,
    account_id: 'account',
    account_name: 'person@example.test',
    fulfillment,
    status: fulfillment === 'failed' ? 'failed' : 'succeeded',
    created_at: '2026-10-01',
    error: fulfillment === 'failed' ? 'Connector unavailable' : null,
    attested_at: null,
    verified_at: fulfillment === 'verified' ? '2026-10-31' : null,
    attempts: 1,
    owner_workgroup_name: 'Application operators',
    origin: { reason: 'Approved removal' },
    request_id: 'request-' + n,
    entitlement_count: 2,
  };
}
function bucket(row) {
  return row.fulfillment === 'verified'
    ? 'verified'
    : ['manual', 'needs_account', 'failed'].includes(row.fulfillment) || row.status === 'failed'
      ? 'needs_attention'
      : row.fulfillment === 'awaiting_verification'
        ? 'awaiting_verification'
        : 'in_progress';
}
async function mount(
  rows,
  { isAdmin = true, hash = isAdmin ? '#fulfillment-admin' : '#fulfillment' } = {},
) {
  const calls = [],
    failures = { save: false, queue: false, detail: false },
    listeners = new Map();
  globalThis.location = { hash };
  globalThis.history = {
    replaceState: (_state, _title, hash) => {
      location.hash = hash;
    },
  };
  globalThis.window = {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name) => listeners.delete(name),
  };
  const request = async (path, body, method) => {
    calls.push({ path, body, method });
    const [route, query] = path.split('?'),
      params = new URLSearchParams(query),
      offset = Number(params.get('offset') || 0);
    const page = (items) => ({
      items: structuredClone(items.slice(offset, offset + 25)),
      total: items.length,
      offset,
      limit: 25,
    });
    if (method === 'POST') {
      if (failures.save) throw new Error('Save failed');
      const row = rows.find((row) => route.includes('/' + row.id + '/'));
      if (route.endsWith('/attest')) {
        row.fulfillment = 'awaiting_verification';
        row.attested_at = '2026-10-31';
        row.attestation = body.comment;
      }
      if (route.endsWith('/account')) {
        row.account_id = body.accountId;
        row.fulfillment = 'pending';
        row.status = 'queued';
      }
      if (route.endsWith('/retry')) {
        row.fulfillment = 'pending';
        row.status = 'queued';
      }
      return {};
    }
    if (route === 'fulfillment/queue') {
      if (failures.queue) throw new Error('Queue unavailable');
      const matching = rows.filter(
        (row) =>
          (!params.get('search') || row.identity_name.includes(params.get('search'))) &&
          (!params.get('status') || row.fulfillment === params.get('status')) &&
          (!params.get('applicationId') || row.application_id === params.get('applicationId')),
      );
      const counts = Object.fromEntries(
        ['needs_attention', 'in_progress', 'awaiting_verification', 'verified'].map((group) => [
          group,
          matching.filter((row) => bucket(row) === group).length,
        ]),
      );
      return { ...page(matching.filter((row) => bucket(row) === params.get('group'))), counts };
    }
    if (route === 'fulfillment/applications') return page([{ id: 'app', name: 'Payroll' }]);
    if (route.endsWith('/entitlements'))
      return page([
        { id: 'keep', name: 'Finance', present: true },
        { id: 'remove', name: 'Payments', present: false },
      ]);
    if (route.endsWith('/accounts'))
      return page([{ id: 'eligible', username: 'eligible@example.test' }]);
    if (failures.detail) throw new Error('Operation not found');
    const row = rows.find((row) => route.endsWith('/' + row.id));
    if (!row) throw new Error('Operation not found');
    return structuredClone(row);
  };
  const root = element('root'),
    app = renderer.createApp({ render: () => h(Fulfillment, { request, isAdmin }) });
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
  const input = (label) => nodes().find((n) => n.props['aria-label'] === label);
  const navigate = async (hash) => {
    location.hash = hash;
    listeners.get('hashchange')?.();
    await settle();
  };
  return { root, app, calls, failures, nodes, button, click, input, navigate };
}
test('fulfillment separates required access, manual completion and source verification; drafts survive navigation, refresh and failed saves', async () => {
  const view = await mount([operation(0), operation(1)]);
  try {
    assert.match(view.root.textContent, /Manual change required/);
    assert.match(view.root.textContent, /Keep access.*another valid grant requires it/);
    assert.match(view.root.textContent, /Access must be absent/);
    assert.equal(
      view.nodes().find((n) => n.textContent === 'View originating request').props.href,
      '#request-insight?id=request-0',
    );
    const textarea = () => view.nodes().find((n) => n.tag === 'textarea');
    textarea().props.onInput({ target: { value: 'Removed Payments; retained Finance' } });
    await view.click('Refresh');
    assert.equal(textarea().props.value, 'Removed Payments; retained Finance');
    view
      .nodes()
      .find((n) => n.tag === 'button' && n.textContent.includes('Person 1'))
      .props.onClick();
    await settle();
    view
      .nodes()
      .find((n) => n.tag === 'button' && n.textContent.includes('Person 0'))
      .props.onClick();
    await settle();
    assert.equal(textarea().props.value, 'Removed Payments; retained Finance');
    view.failures.save = true;
    await view.click('Record completion');
    assert.match(view.root.textContent, /Save failed/);
    assert.equal(textarea().props.value, 'Removed Payments; retained Finance');
    view.failures.save = false;
    const save = view.button('Record completion');
    save.props.onClick();
    save.props.onClick();
    await settle();
    assert.equal(
      view.calls.filter((call) => call.method === 'POST').length,
      2,
      'one failed and one successful save; second click is ignored',
    );
    assert.match(
      view.root.textContent,
      /Completion recorded. Source verification is still required/,
    );
    assert.match(view.root.textContent, /outside the current queue filters/);
    assert.match(view.root.textContent, /Manual completion recorded/);
    assert.ok(view.button('Check source again'));
    assert.ok(!view.nodes().some((n) => n.tag === 'textarea'));
    await view.click('Check source again');
    assert.match(view.root.textContent, /Source check queued/);
    assert.ok(
      !view.calls.some((call) => /aggregation/.test(call.path)),
      'checking source must not start aggregation',
    );
  } finally {
    view.app.unmount();
  }
});
test('fulfillment searches and pages beyond the previous 100-operation limit; filters and selection are shareable', async () => {
  const view = await mount(Array.from({ length: 126 }, (_, n) => operation(n)));
  try {
    assert.match(view.root.textContent, /Needs attention \(126\)/);
    for (let page = 1; page <= 4; page++) await view.click('Next');
    assert.ok(
      view.calls.some(
        (call) => call.path.startsWith('fulfillment/queue?') && call.path.includes('offset=100'),
      ),
    );
    assert.match(view.root.textContent, /Person 100/);
    view.input('Search people, applications or access').props['onUpdate:modelValue']('Person 125');
    view
      .nodes()
      .find((n) => n.tag === 'form')
      .props.onSubmit({ preventDefault() {} });
    await settle();
    assert.ok(
      view.calls
        .filter((call) => call.path.startsWith('fulfillment/queue?'))
        .at(-1)
        .path.includes('offset=0'),
    );
    assert.match(location.hash, /fulfillment-admin\/operation-125\?/);
    assert.match(location.hash, /search=Person\+125/);
    await view.navigate('#fulfillment-admin/operation-0?group=verified');
    assert.match(view.root.textContent, /outside the current queue filters/);
    assert.match(view.root.textContent, /Person 0/);
    assert.ok(view.calls.some((call) => call.path === 'fulfillment/operation-0?scope=all'));
    view.failures.detail = true;
    await view.navigate('#fulfillment-admin/unknown');
    assert.match(view.root.textContent, /Operation not found/);
    assert.ok(
      !view.button('Record completion'),
      'a failed direct link must not expose the previous operation actions',
    );
  } finally {
    view.app.unmount();
  }
});
test('personal tasks use assigned scope and explain administrator blockers without exposing account or retry controls', async () => {
  const view = await mount([operation(0, 'failed')], { isAdmin: false });
  try {
    assert.match(view.root.textContent, /Fulfillment tasks/);
    assert.match(view.root.textContent, /administrator must resolve/);
    assert.ok(!view.button('Retry operation'));
    assert.ok(!view.button('Use account'));
    assert.ok(
      view.calls.every((call) => call.method === 'POST' || call.path.includes('scope=mine')),
    );
    assert.ok(!view.calls.some((call) => call.path.includes('/accounts')));
    assert.ok(!view.nodes().some((n) => n.props.href?.startsWith('#request-insight')));
  } finally {
    view.app.unmount();
  }
});
test('account selection queues only an eligible account and missing-account manual work cannot be attested', async () => {
  const row = { ...operation(0), account_id: null, account_name: null };
  const view = await mount([row]);
  try {
    assert.match(view.root.textContent, /import or correlate an account/);
    assert.ok(!view.button('Record completion'));
    const select = view
      .nodes()
      .find((n) => n.tag === 'select' && n.props.id !== 'fulfillment-status');
    select.props.onChange({ target: { value: 'eligible' } });
    await settle();
    await view.click('Use account');
    assert.deepEqual(
      view.calls.find((call) => call.method === 'POST'),
      { path: 'fulfillment/operation-0/account', method: 'POST', body: { accountId: 'eligible' } },
    );
    assert.match(view.root.textContent, /Account selected. Operation queued/);
    assert.match(view.root.textContent, /queued for background processing/);
  } finally {
    view.app.unmount();
  }
});
test('verified changes show source confirmation without mutation controls; saved actions remain distinguishable from refresh failures', async () => {
  const verified = await mount([operation(0, 'verified')], {
    hash: '#fulfillment-admin/operation-0?group=verified',
  });
  try {
    assert.match(verified.root.textContent, /Required access confirmed/);
    assert.ok(!verified.button('Check source again'));
    assert.ok(!verified.button('Retry operation'));
    assert.ok(!verified.button('Record completion'));
  } finally {
    verified.app.unmount();
  }
  const view = await mount([operation(0, 'failed')]);
  try {
    view.failures.queue = true;
    await view.click('Retry operation');
    assert.match(view.root.textContent, /Retry queued/);
    assert.match(view.root.textContent, /Queue unavailable/);
  } finally {
    view.app.unmount();
  }
});
