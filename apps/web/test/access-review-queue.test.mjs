import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h } from 'vue';
import { compileExports } from './support/compile-vue.mjs';
import { element, renderer, flatten, settle } from './support/vue-host.mjs';
const { default: Queue } = await compileExports(
  "export { default } from './features/certifications/views/Certifications.vue';",
  {
    'OwnerSelector.vue': `import { h } from 'vue'; export default { props: ['optionsPath','detailPath','disabled'], emits: ['update:identityId','update:workgroupId'], setup(props,{emit}) { return () => h('input',{ 'aria-label':'New reviewer', 'data-options':props.optionsPath,'data-detail':props.detailPath,disabled:props.disabled,onInput:e=>{emit('update:identityId',e.target.value.startsWith('group')?'':e.target.value);emit('update:workgroupId',e.target.value.startsWith('group')?e.target.value:'');} }); } };`,
  },
);
const item = (n, overrides = {}) => ({
  id: `review-${n}`,
  campaign_id: `campaign-${n % 2}`,
  campaign_name: `Campaign ${n % 2}`,
  campaign_status: 'active',
  due_at: '2030-01-01T12:00:00Z',
  version: n + 1,
  target_type: 'role',
  decision: null,
  comment: null,
  decided_at: null,
  can_decide: true,
  reviewer_identity_id: 'reviewer',
  reviewer_name: 'Reviewer',
  reviewer_status: 'active',
  operations: [],
  resolution_reason: null,
  snapshot: {
    identityName: `Person ${n}`,
    targetName: `Access ${n}`,
    source: 'manual',
    reason: 'Finance responsibilities',
    validUntil: null,
    entitlements: [
      {
        id: `entitlement-${n}`,
        application_id: 'app',
        application_name: 'Payroll',
        name: 'Manage payroll',
        privileged: true,
      },
    ],
    observations: [],
  },
  ...overrides,
});
async function mount(rows) {
  const calls = [];
  const failures = { decision: false, load: false, afterDecision: false };
  const request = async (path, body, method) => {
    calls.push({ path, body, method });
    if (method === 'POST') {
      if (path.endsWith('/reassignment-preview'))
        return {
          name: 'Replacement',
          kind: body.reviewerWorkgroupId ? 'workgroup' : 'identity',
          eligibleCount: 1,
          reviewers: [],
          canAssign: true,
          message: 'Ready to reassign',
        };
      if (path.endsWith('/reassign')) {
        if (failures.decision) throw new Error('Review changed. Refresh before reassigning.');
        const index = rows.findIndex((row) => path.includes(`/items/${row.id}/`));
        assert.equal(body.version, rows[index].version);
        rows.splice(index, 1);
        return {};
      }
      if (failures.decision) throw new Error('Review changed. Refresh before deciding.');
      const record = rows.find((row) => path.includes(`/items/${row.id}/`));
      assert.ok(record);
      assert.equal(body.version, record.version);
      record.decision = body.decision;
      record.comment = body.comment;
      record.decided_at = '2030-01-01T12:01:00Z';
      if (failures.afterDecision) failures.load = true;
      return {};
    }
    assert.ok(
      path.startsWith('certification-campaigns/reviews?'),
      'personal view must use the cross-campaign queue',
    );
    if (failures.load) throw new Error('Unable to load reviews');
    const query = new URLSearchParams(path.split('?')[1]);
    const offset = Number(query.get('offset'));
    const status = query.get('status');
    const search = query.get('search').toLowerCase();
    const matches = rows.filter(
      (row) =>
        (status === 'pending' ? !row.decision : !!row.decision) &&
        `${row.snapshot.identityName} ${row.snapshot.targetName} Payroll ${row.campaign_name}`
          .toLowerCase()
          .includes(search),
    );
    return structuredClone({
      items: matches.slice(offset, offset + 20),
      total: matches.length,
      pending: rows.filter((row) => !row.decision).length,
      offset,
      limit: 20,
    });
  };
  const root = element('root');
  const app = renderer.createApp({ render: () => h(Queue, { request, isAdmin: false }) });
  app.mount(root);
  await settle();
  const nodes = () => flatten(root);
  const button = (label) =>
    nodes().find((n) => n.tag === 'button' && n.textContent.trim() === label);
  const click = async (label) => {
    const target = button(label);
    assert.ok(target, `button ${label}`);
    if (target.props.disabled) await new Promise((resolve) => setTimeout(resolve, 550));
    assert.ok(!target.props.disabled);
    target.props.onClick();
    await settle();
  };
  const current = () => nodes().find((n) => n.props['aria-label'] === 'Current access review');
  return { app, root, calls, failures, nodes, button, click, current };
}

test('opens the first review with clear decision context and advances across campaigns after saving', async () => {
  const view = await mount([item(0), item(1)]);
  try {
    assert.match(view.current().textContent, /Should Person 0 keep this access/);
    assert.match(view.current().textContent, /Access 0/);
    assert.match(view.current().textContent, /Payroll/);
    assert.match(view.current().textContent, /Finance responsibilities/);
    assert.match(view.current().textContent, /Privileged access/);
    assert.equal(view.calls.length, 1, 'opening a campaign is unnecessary');
    await view.click('Keep access');
    assert.match(view.current().textContent, /Should Person 1 keep this access/);
    assert.match(view.root.textContent, /Kept Access 0 for Person 0/);
    const post = view.calls.find((call) => call.method === 'POST');
    assert.deepEqual(post, {
      path: 'certification-campaigns/campaign-0/items/review-0/decision',
      method: 'POST',
      body: { decision: 'keep', comment: '', version: 1 },
    });
    assert.ok(view.nodes().some((n) => n.tag === 'h2' && n.focused));
    await view.click('Keep access');
    assert.match(view.root.textContent, /all caught up/);
    assert.equal(view.button('Keep access'), undefined);
    await view.click('Reviewed');
    assert.ok(view.current());
    assert.equal(view.button('Keep access'), undefined);
    assert.match(view.current().textContent, /Decided/);
  } finally {
    view.app.unmount();
  }
});

test('navigation crosses page boundaries without decisions and comments stay with their review', async () => {
  const view = await mount(Array.from({ length: 22 }, (_, n) => item(n)));
  try {
    view
      .nodes()
      .find((n) => n.tag === 'textarea')
      .props['onUpdate:modelValue']('Keep for month-end close');
    await view.click('Next review');
    assert.match(view.current().textContent, /Person 1/);
    assert.equal(view.nodes().find((n) => n.tag === 'textarea').value, '');
    await view.click('Previous review');
    assert.equal(view.nodes().find((n) => n.tag === 'textarea').value, 'Keep for month-end close');
    const row = view
      .nodes()
      .find((n) => n.tag === 'button' && n.textContent.startsWith('Person 19'));
    row.props.onClick();
    await settle();
    await view.click('Next review');
    assert.match(view.current().textContent, /Should Person 20 keep/);
    assert.ok(view.calls.some((call) => call.path.endsWith('offset=20')));
    assert.equal(view.calls.filter((call) => call.method === 'POST').length, 0);
    await view.click('Keep access');
    assert.match(view.current().textContent, /Should Person 21 keep/);
    await view.click('Keep access');
    assert.match(view.current().textContent, /Should Person 0 keep/);
    assert.equal(view.nodes().find((n) => n.tag === 'textarea').value, 'Keep for month-end close');
  } finally {
    view.app.unmount();
  }
});

test('revocation identifies the exact person and access and requires explicit confirmation', async () => {
  const view = await mount([item(0), item(1)]);
  try {
    await view.click('Revoke access');
    assert.equal(view.calls.filter((call) => call.method === 'POST').length, 0);
    const confirmation = view.nodes().find((n) => n.props['aria-label'] === 'Confirm revocation');
    assert.match(confirmation.textContent, /Access 0/);
    assert.match(confirmation.textContent, /Person 0/);
    await view.click('Cancel');
    assert.equal(view.calls.filter((call) => call.method === 'POST').length, 0);
    await view.click('Revoke access');
    await view.click('Confirm revocation');
    assert.equal(view.calls.find((call) => call.method === 'POST').body.decision, 'revoke');
    assert.match(view.current().textContent, /Should Person 1 keep/);
  } finally {
    view.app.unmount();
  }
});

test('failed decisions preserve the current review and comment; saved decisions cannot be resubmitted after reload failure', async () => {
  const view = await mount([item(0), item(1)]);
  try {
    view
      .nodes()
      .find((n) => n.tag === 'textarea')
      .props['onUpdate:modelValue']('Evidence checked');
    view.failures.decision = true;
    await view.click('Keep access');
    assert.match(view.root.textContent, /Review changed/);
    assert.match(view.current().textContent, /Should Person 0 keep/);
    assert.equal(view.nodes().find((n) => n.tag === 'textarea').value, 'Evidence checked');
    view.failures.decision = false;
    view.failures.afterDecision = true;
    await view.click('Keep access');
    assert.match(
      view.root.textContent,
      /Your decision was saved, but the next review could not be loaded/,
    );
    assert.equal(view.button('Keep access'), undefined);
    view.failures.load = false;
    await view.click('Refresh');
    assert.match(view.current().textContent, /Should Person 1 keep/);
  } finally {
    view.app.unmount();
  }
});

test('server search resets pagination and never presents a filtered empty result as an empty global queue', async () => {
  const view = await mount([item(0), item(1)]);
  try {
    view
      .nodes()
      .find((n) => n.props.id === 'review-search')
      .props['onUpdate:modelValue']('Person 1');
    view
      .nodes()
      .find((n) => n.tag === 'form')
      .props.onSubmit({ preventDefault() {} });
    await settle();
    assert.match(view.current().textContent, /Should Person 1 keep/);
    assert.ok(view.calls.some((call) => call.path.includes('search=Person+1&offset=0')));
    await view.click('Keep access');
    assert.match(view.root.textContent, /No matching reviews/);
    assert.doesNotMatch(view.root.textContent, /all caught up/);
    await view.click('Clear');
    assert.match(view.current().textContent, /Should Person 0 keep/);
  } finally {
    view.app.unmount();
  }
});

test('review items without independent decision permission never expose decision actions', async () => {
  const view = await mount([item(0, { can_decide: false })]);
  try {
    assert.equal(view.button('Keep access'), undefined);
    assert.equal(view.button('Revoke access'), undefined);
    assert.match(view.current().textContent, /cannot be decided by you/);
  } finally {
    view.app.unmount();
  }
});

test('a double-click cannot decide the next review after a fast save', async () => {
  const view = await mount([item(0), item(1)]);
  try {
    view.button('Keep access').props.onClick({ detail: 1 });
    await settle();
    assert.match(view.current().textContent, /Should Person 1 keep/);
    assert.ok(view.button('Keep access').props.disabled);
    // The new DOM button may report a fresh click count rather than a double-click.
    view.button('Keep access').props.onClick({ detail: 1 });
    await settle();
    assert.equal(view.calls.filter((call) => call.method === 'POST').length, 1);
    assert.match(view.current().textContent, /Should Person 1 keep/);
  } finally {
    view.app.unmount();
  }
});

test('personal reviewers can reassign to a person or workgroup and continue with the next review', async () => {
  for (const target of ['replacement', 'group-team']) {
    const view = await mount([item(0), item(1)]);
    try {
      view
        .nodes()
        .find((n) => n.tag === 'button' && n.props.title === 'Reassign reviewer')
        .props.onClick();
      await settle();
      assert.equal(view.button('Keep access'), undefined);
      const picker = view.nodes().find((n) => n.props['aria-label'] === 'New reviewer');
      assert.equal(
        picker.props['data-options'],
        'certification-campaigns/campaign-0/items/review-0/reviewer-options',
      );
      assert.equal(picker.props['data-detail'], picker.props['data-options']);
      picker.props.onInput({ target: { value: target } });
      view
        .nodes()
        .find((n) => n.tag === 'textarea')
        .props['onUpdate:modelValue']('Cover my absence');
      await settle();
      view
        .nodes()
        .find((n) => n.tag === 'form' && n.textContent.includes('Reassign review'))
        .props.onSubmit({ preventDefault() {} });
      await settle();
      const saved = view.calls.find((c) => c.path.endsWith('/reassign'));
      assert.deepEqual(saved.body, {
        reviewerIdentityId: target.startsWith('group') ? undefined : target,
        reviewerWorkgroupId: target.startsWith('group') ? target : undefined,
        comment: 'Cover my absence',
        version: 1,
      });
      assert.match(view.current().textContent, /Should Person 1 keep this access/);
      assert.match(view.root.textContent, /Review reassigned/);
    } finally {
      view.app.unmount();
    }
  }
});
test('personal reassignment retains the reason on conflict and is hidden without decision authority', async () => {
  const view = await mount([item(0)]);
  try {
    view
      .nodes()
      .find((n) => n.props.title === 'Reassign reviewer')
      .props.onClick();
    await settle();
    view
      .nodes()
      .find((n) => n.props['aria-label'] === 'New reviewer')
      .props.onInput({ target: { value: 'replacement' } });
    view
      .nodes()
      .find((n) => n.tag === 'textarea')
      .props['onUpdate:modelValue']('Coverage');
    await settle();
    view.failures.decision = true;
    view
      .nodes()
      .find((n) => n.tag === 'form' && n.textContent.includes('Reassign review'))
      .props.onSubmit({ preventDefault() {} });
    await settle();
    assert.match(view.root.textContent, /Refresh before reassigning/);
    assert.equal(view.nodes().find((n) => n.tag === 'textarea').value, 'Coverage');
    assert.match(view.current().textContent, /Person 0/);
  } finally {
    view.app.unmount();
  }
  const denied = await mount([item(1, { can_decide: false })]);
  try {
    assert.ok(!denied.nodes().some((n) => n.props.title === 'Reassign reviewer'));
  } finally {
    denied.app.unmount();
  }
});
