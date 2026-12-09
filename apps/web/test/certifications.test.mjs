import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h } from 'vue';
import { compileExports } from './support/compile-vue.mjs';
import { element, renderer, flatten, settle, setTeleportRoot } from './support/vue-host.mjs';
const previousDocument = globalThis.document;
globalThis.document = { activeElement: element('button') };
after(() => {
  if (previousDocument === undefined) delete globalThis.document;
  else globalThis.document = previousDocument;
});
const { default: Certifications } = await compileExports(
  "export { default } from './features/certifications/views/Certifications.vue';",
  {
    'OwnerSelector.vue': `import { h } from 'vue'; export default { props: ['identityId', 'disabled'], emits: ['update:identityId', 'update:workgroupId'], setup(props, { emit }) { return () => h('input', { 'aria-label': 'Reviewer selector', value: props.identityId, disabled: props.disabled, onInput: event => { const value = event.target.value; emit('update:workgroupId', value.startsWith('group') ? value : ''); emit('update:identityId', value.startsWith('group') ? '' : value); } }); } };`,
  },
);
const campaign = {
  id: 'campaign',
  name: 'Quarterly payroll review',
  status: 'active',
  reviewer_mode: 'manager',
  reviewer_names: ['Alex Manager', 'Blair Owner', 'Casey Reviewer'],
  reviewer_count: 4,
  due_at: '2030-01-01T12:00:00Z',
  membership_type: 'role',
  identity_ids: [],
  role_ids: [],
  authorization_ids: [],
};
const review = {
  id: 'item',
  version: 3,
  target_type: 'role',
  decision: null,
  reviewer_identity_id: 'alex',
  reviewer_name: 'Alex Manager',
  reviewer_status: 'active',
  can_decide: false,
  resolution_reason: null,
  operations: [],
  snapshot: {
    identityName: 'Taylor Employee',
    targetName: 'Payroll administrator',
    source: 'manual',
    reason: 'Finance team',
    validUntil: null,
    entitlements: [
      { id: 'entitlement', application_name: 'Payroll', name: 'Manage payroll', privileged: true },
    ],
    observations: [],
  },
};
const missing = {
  ...review,
  id: 'missing',
  reviewer_identity_id: null,
  reviewer_name: null,
  reviewer_status: null,
};
async function mount({
  currentCampaign = { ...campaign },
  rows = [structuredClone(review), structuredClone(missing)],
} = {}) {
  const calls = [],
    failures = { save: false };
  const counts = () => ({
    total: rows.length,
    pending: rows.filter((r) => !r.decision).length,
    kept: rows.filter((r) => r.decision === 'keep').length,
    revoked: rows.filter((r) => r.decision === 'revoke').length,
  });
  const needs = (row) =>
    !row.decision && (!row.reviewer_identity_id || row.reviewer_status !== 'active');
  const current = () => ({
    ...currentCampaign,
    ...counts(),
    needs_reviewer: rows.filter(needs).length,
  });
  const request = async (path, body, method) => {
    calls.push({ path, body, method });
    if (method === 'POST') {
      if (path.endsWith('/reassignment-preview'))
        return {
          name: body.reviewerWorkgroupId ? 'Review team' : 'New Reviewer',
          kind: body.reviewerWorkgroupId ? 'workgroup' : 'identity',
          eligibleCount: body.reviewerWorkgroupId === 'group-empty' ? 0 : 2,
          reviewers: [{ id: 'alex', name: 'Alex Manager' }],
          canAssign: body.reviewerWorkgroupId !== 'group-empty',
          message:
            body.reviewerWorkgroupId === 'group-empty'
              ? 'No eligible members'
              : 'The first decision completes this review.',
        };
      if (failures.save) throw new Error('Review changed; reload before reassigning');
      if (path.endsWith('/reassign')) {
        const row = rows.find((r) => path.includes(`/items/${r.id}/`));
        assert.equal(body.version, row.version);
        Object.assign(row, {
          reviewer_identity_id: body.reviewerIdentityId,
          reviewer_name: 'New Reviewer',
          reviewer_status: 'active',
          version: row.version + 1,
        });
      }
      if (path.endsWith('/launch')) currentCampaign.status = 'active';
      if (path.endsWith('/close')) currentCampaign.status = 'closed';
      return {};
    }
    if (path === 'certification-campaigns/options') return { applications: [], identityTypes: [] };
    const query = new URLSearchParams(path.split('?')[1]);
    const offset = Number(query.get('offset'));
    if (path.startsWith('certification-campaigns?'))
      return { items: offset ? [] : [current()], total: 1, hasMore: false };
    const status = query.get('status'),
      search = (query.get('search') || '').toLowerCase();
    const filtered = rows.filter(
      (r) =>
        (status === 'all' ||
          (status === 'pending' && !r.decision) ||
          (status === 'needs-reviewer' && needs(r)) ||
          r.decision === status) &&
        `${r.snapshot.identityName} ${r.snapshot.targetName} ${r.reviewer_name || ''}`
          .toLowerCase()
          .includes(search),
    );
    return structuredClone({
      campaign: current(),
      items: filtered.slice(offset, offset + 50),
      ...counts(),
      filtered_total: filtered.length,
      remediation: { total: 2, verified: 1 },
    });
  };
  const root = element('root');
  setTeleportRoot(root);
  const app = renderer.createApp({ render: () => h(Certifications, { request, isAdmin: true }) });
  app.mount(root);
  await settle();
  const nodes = () => flatten(root);
  const button = (label) =>
    nodes().find((n) => n.tag === 'button' && n.textContent.trim() === label);
  const click = async (label) => {
    const target = button(label);
    assert.ok(target, label);
    assert.ok(!target.props.disabled, label);
    target.props.onClick();
    await settle();
  };
  const open = () => click(currentCampaign.name);
  return { app, root, nodes, calls, failures, button, click, open, rows };
}

test('campaigns expose named reviewers, progress and server-side filters with context retained on return', async () => {
  const view = await mount();
  try {
    assert.match(view.root.textContent, /Alex Manager, Blair Owner, Casey Reviewer and 1 more/);
    assert.match(view.root.textContent, /1 needs a reviewer/);
    const search = view.nodes().find((n) => n.props.id === 'campaign-search');
    search.props['onUpdate:modelValue']('Payroll');
    view
      .nodes()
      .find((node) => node.tag === 'form')
      .props.onSubmit({ preventDefault() {} });
    await settle();
    assert.ok(view.calls.some((c) => c.path.includes('search=Payroll')));
    await view.open();
    assert.match(view.root.textContent, /Review decisions/);
    assert.match(view.root.textContent, /Application changes/);
    assert.match(view.root.textContent, /Privileged access/);
    await view.click('Back to campaigns');
    assert.equal(view.nodes().find((n) => n.props.id === 'campaign-search').value, 'Payroll');
  } finally {
    view.app.unmount();
  }
});

test('missing reviewer filter opens reassignment directly and submits a reason and exact revision', async () => {
  const view = await mount();
  try {
    await view.open();
    await view.click('Resolve assignments');
    assert.ok(view.calls.some((c) => c.path.includes('status=needs-reviewer')));
    assert.match(view.root.textContent, /All \(2\)/, 'campaign counts stay global');
    await view.click('Assign reviewer');
    assert.ok(view.nodes().some((n) => n.tag === 'dialog' && n.open));
    assert.match(view.root.textContent, /Reassign review/);
    assert.equal(view.button('Keep'), undefined, 'administration never grants decision authority');
    assert.ok(view.button('Save reviewer').props.disabled);
    view
      .nodes()
      .find((n) => n.props['aria-label'] === 'Reviewer selector')
      .props.onInput({ target: { value: 'new-reviewer' } });
    view
      .nodes()
      .find((n) => n.tag === 'textarea')
      .props['onUpdate:modelValue']('Cover absent manager');
    await settle();
    const form = view
      .nodes()
      .find((n) => n.tag === 'form' && n.textContent.includes('Reassign review'));
    form.props.onSubmit({ preventDefault() {} });
    await settle();
    assert.deepEqual(
      view.calls.find((c) => c.path.endsWith('/reassign')),
      {
        path: 'certification-campaigns/campaign/items/missing/reassign',
        body: {
          reviewerIdentityId: 'new-reviewer',
          reviewerWorkgroupId: undefined,
          comment: 'Cover absent manager',
          version: 3,
        },
        method: 'POST',
      },
    );
    assert.equal(view.nodes().filter((n) => n.tag === 'dialog' && n.open).length, 0);
    assert.match(view.root.textContent, /No reviews match these filters/);
    assert.match(view.root.textContent, /Reviewer reassigned and notified/);
  } finally {
    view.app.unmount();
  }
});

test('review pagination uses filtered counts and changing filters resets to the first page', async () => {
  const rows = Array.from({ length: 51 }, (_, i) => ({
    ...structuredClone(review),
    id: `item-${i}`,
  }));
  rows.push({ ...structuredClone(review), id: 'kept', decision: 'keep' });
  const view = await mount({ rows });
  try {
    await view.open();
    assert.match(view.root.textContent, /1–50 of 51/);
    await view.click('Next');
    assert.ok(view.calls.at(-1).path.includes('offset=50'));
    await view.click('Kept (1)');
    assert.ok(view.calls.at(-1).path.includes('offset=0'));
    assert.ok(view.calls.at(-1).path.includes('status=keep'));
    assert.match(view.root.textContent, /1–1 of 1/);
    await view.click('Scope and history');
    assert.match(view.root.textContent, /Only the assigned person or an eligible member/);
  } finally {
    view.app.unmount();
  }
});

test('launch and closure require explicit confirmation; closure uses total unresolved count despite review filters', async () => {
  const draft = await mount({ currentCampaign: { ...campaign, status: 'draft' }, rows: [] });
  try {
    await draft.open();
    assert.match(draft.root.textContent, /Campaign scope/);
    await draft.click('Launch campaign');
    assert.equal(draft.calls.filter((c) => c.method === 'POST').length, 0);
    await draft.click('Confirm launch');
    assert.equal(
      draft.calls.find((c) => c.method === 'POST').path,
      'certification-campaigns/campaign/launch',
    );
  } finally {
    draft.app.unmount();
  }
  const view = await mount();
  try {
    await view.open();
    await view.click('Kept (0)');
    await view.click('Close campaign');
    assert.match(view.root.textContent, /2 reviews remain unresolved/);
    assert.ok(view.button('Confirm closure').props.disabled);
    view
      .nodes()
      .find((n) => n.tag === 'textarea')
      .props['onUpdate:modelValue']('Review changed scope in a new campaign');
    await settle();
    const form = view
      .nodes()
      .find((n) => n.tag === 'form' && n.textContent.includes('Closure reason'));
    form.props.onSubmit({ preventDefault() {} });
    await settle();
    assert.equal(
      view.calls.find((c) => c.method === 'POST').body.comment,
      'Review changed scope in a new campaign',
    );
    assert.equal(view.button('Close campaign'), undefined);
    await view.click('Needs reviewer (1)');
    assert.equal(view.button('Assign reviewer'), undefined);
    assert.match(view.root.textContent, /reassignment and decisions are no longer available/);
  } finally {
    view.app.unmount();
  }
});

test('reassignment conflicts remain inside the open dialog without losing the entered reason', async () => {
  const view = await mount();
  try {
    await view.open();
    await view.click('Assign reviewer');
    view
      .nodes()
      .find((n) => n.props['aria-label'] === 'Reviewer selector')
      .props.onInput({ target: { value: 'replacement' } });
    view
      .nodes()
      .find((n) => n.tag === 'textarea')
      .props['onUpdate:modelValue']('Coverage');
    await settle();
    view.failures.save = true;
    view
      .nodes()
      .find((n) => n.tag === 'form' && n.textContent.includes('Reassign review'))
      .props.onSubmit({ preventDefault() {} });
    await settle();
    const dialog = view.nodes().find((n) => n.tag === 'dialog' && n.open);
    assert.ok(dialog);
    assert.match(dialog.textContent, /Review changed/);
    assert.equal(view.nodes().find((n) => n.tag === 'textarea').value, 'Coverage');
  } finally {
    view.app.unmount();
  }
});

test('workgroup reassignment previews eligible members and blocks an empty group', async () => {
  const view = await mount();
  try {
    await view.open();
    const reassign = view
      .nodes()
      .find(
        (n) =>
          n.tag === 'button' &&
          n.props['aria-label'] === 'Reassign review assigned to Alex Manager',
      );
    assert.ok(reassign);
    assert.equal(reassign.props.title, 'Reassign reviewer');
    reassign.props.onClick();
    await settle();
    const choose = (value) =>
      view
        .nodes()
        .find((n) => n.props['aria-label'] === 'Reviewer selector')
        .props.onInput({ target: { value } });
    choose('group-empty');
    view
      .nodes()
      .find((n) => n.tag === 'textarea')
      .props['onUpdate:modelValue']('Team coverage');
    await settle();
    assert.match(view.root.textContent, /No eligible members/);
    assert.ok(view.button('Save reviewer').props.disabled);
    choose('group-team');
    await settle();
    assert.match(view.root.textContent, /2 eligible reviewers: Alex Manager/);
    assert.match(view.root.textContent, /first decision completes/);
    assert.equal(view.button('Save reviewer').props.disabled, false);
    view
      .nodes()
      .find((n) => n.tag === 'form' && n.textContent.includes('Reassign review'))
      .props.onSubmit({ preventDefault() {} });
    await settle();
    assert.deepEqual(view.calls.find((c) => c.path.endsWith('/reassign')).body, {
      reviewerIdentityId: undefined,
      reviewerWorkgroupId: 'group-team',
      comment: 'Team coverage',
      version: 3,
    });
  } finally {
    view.app.unmount();
  }
});
