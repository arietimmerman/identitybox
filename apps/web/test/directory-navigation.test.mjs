import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, nextTick } from 'vue';
import { compileExports } from './support/compile-vue.mjs';
import { element, renderer, flatten, settle, setTeleportRoot } from './support/vue-host.mjs';

const {
  Identities,
  ObjectHistory,
  History,
  Lifecycle,
  Accounts,
  Workgroups,
  Entitlements,
  RequestInsight,
  AccessRequests,
  Applications,
  createApiClient,
} = await compileExports(
  `export { default as Workgroups } from './features/workgroups/views/Workgroups.vue'; export { default as Identities } from './features/identities/views/Identities.vue'; export { default as ObjectHistory } from './shared/components/ObjectHistory.vue'; export { default as History } from './features/history/views/History.vue'; export { default as Lifecycle } from './features/lifecycle/views/Lifecycle.vue'; export { createApiClient } from './shared/api/api-client'; export { default as Applications } from './features/applications/views/Applications.vue'; export { default as AccessRequests } from './features/access-requests/views/AccessRequests.vue'; export { default as RequestInsight } from './features/access-requests/views/RequestInsight.vue'; export { default as Accounts } from './features/accounts/views/Accounts.vue'; export { default as Entitlements } from './features/entitlements/views/Entitlements.vue';`,
  {
    '/IdentitySelector.vue': `import { h } from 'vue'; export default { props: ['modelValue'], emits: ['update:modelValue'], render() { return h('button', { onClick: () => this.$emit('update:modelValue', 'person-new') }, 'Pick replacement identity'); } }`,
    '/OwnerSelector.vue': 'export default { render: () => null }',
  },
);

function browser(hash) {
  const listeners = new Map();
  globalThis.Document = class Document {};
  globalThis.ShadowRoot = class ShadowRoot {};
  globalThis.document = { activeElement: null, getElementById: () => null };
  globalThis.location = { hash };
  globalThis.history = {
    replaceState: (_state, _title, hash) => {
      location.hash = hash;
    },
  };
  globalThis.window = {
    addEventListener: (name, handler) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(handler);
    },
    removeEventListener: (name, handler) => listeners.get(name)?.delete(handler),
  };
  return async (hash) => {
    location.hash = hash;
    for (const handler of [...(listeners.get('hashchange') ?? [])]) handler();
    await settle();
  };
}
function mount(Component, request, extraProps = {}) {
  const root = element('root');
  setTeleportRoot(root);
  const withTags = (path, ...args) =>
    path.startsWith('internal-access/tag-options?')
      ? Promise.resolve({ items: [], total: 0, assigned: [], assignedTruncated: false })
      : request(path, ...args);
  const app = renderer.createApp({
    render: () => h(Component, { request: withTags, ...extraProps }),
  });
  app.mount(root);
  return { root, app };
}

test('accounts reuse reporting, restore scope and pagination, and keep correlation shortcuts and detail return context', async () => {
  const navigate = browser('#accounts?applicationId=app-a&accountType=service&offset=25');
  const calls = [];
  const { app, root } = mount(Accounts, async (path, body) => {
    calls.push({ path, body });
    if (path === 'reporting/catalog')
      return {
        accounts: {
          label: 'Accounts',
          fields: ['username', 'status'].map((key) => ({
            key,
            label: key,
            type: 'string',
            operators: [],
          })),
          relations: {},
        },
      };
    if (path === 'reports') return [];
    if (path === 'reporting/validate') return { definition: body.definition, expression: 'true' };
    if (path === 'reporting/query')
      return {
        items: [
          {
            id: 'account-a',
            values: {
              username: 'alice',
              applicationName: 'Payroll',
              identityName: 'Alice Example',
              manuallyCorrelated: true,
            },
          },
          {
            id: 'account-b',
            values: {
              username: 'unlinked',
              applicationName: 'Payroll',
              identityName: null,
              manuallyCorrelated: false,
            },
          },
        ],
        columns: [
          { key: 'username', label: 'Account' },
          { key: 'applicationName', label: 'Application' },
          { key: 'identityName', label: 'Linked identity' },
          { key: 'manuallyCorrelated', label: 'Manually correlated' },
        ],
        total: 100,
        offset: body.offset,
        limit: 25,
        executedAt: new Date().toISOString(),
      };
    return { items: [], total: 0, offset: 0 };
  });
  try {
    await settle();
    const query = calls.find((c) => c.path === 'reporting/query').body;
    assert.equal(query.offset, 25);
    assert.equal(query.definition.dataset, 'accounts');
    assert.ok(query.definition.columns.includes('identityName'));
    assert.ok(query.definition.columns.includes('applicationName'));
    assert.equal(
      query.definition.columns.some((c) => ['identity.count', 'application.count'].includes(c)),
      false,
    );
    assert.ok(root.textContent.includes('Alice Example'));
    assert.ok(root.textContent.includes('Payroll'));
    assert.ok(
      flatten(root).some(
        (n) =>
          n.tag === 'span' && n.textContent === 'Uncorrelated' && n.props.class?.includes('badge'),
      ),
    );
    assert.ok(
      flatten(root).some(
        (n) =>
          n.tag === 'span' &&
          n.textContent === 'Manually correlated' &&
          n.props.class?.includes('badge'),
      ),
    );

    assert.ok(JSON.stringify(query.definition.filter).includes('app-a'));
    assert.ok(JSON.stringify(query.definition.filter).includes('service'));
    assert.equal(
      calls.some((c) => c.path.startsWith('accounts?')),
      false,
    );
    const correlation = () =>
      flatten(root).find(
        (n) =>
          n.tag === 'select' &&
          n.children.some((c) => c.tag === 'option' && c.props.value === 'manual'),
      );
    correlation().props['onUpdate:modelValue']('manual');
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle();
    const manualQuery = calls.filter((c) => c.path === 'reporting/query').at(-1).body;
    assert.ok(JSON.stringify(manualQuery.definition.filter).includes('manuallyCorrelated'));
    assert.ok(JSON.stringify(manualQuery.definition.filter).includes('app-a'));
    const link = flatten(root).find((n) => n.tag === 'a' && n.textContent === 'alice');
    assert.ok(link.props.href.startsWith('#accounts/account-a?'));
    const savedSearch = link.props.href.replace('/account-a?', '?');
    const params = new URLSearchParams(savedSearch.split('?')[1]);
    assert.equal(params.get('applicationId'), 'app-a');
    assert.equal(params.get('accountType'), 'service');
    assert.equal(params.get('correlation'), 'manual');
    const advanced = flatten(root).find(
      (n) => n.tag === 'a' && n.textContent === 'Open in reports',
    );
    assert.deepEqual(
      JSON.parse(new URLSearchParams(advanced.props.href.split('?')[1]).get('query')),
      manualQuery.definition,
    );
    await navigate(savedSearch);
    correlation().props['onUpdate:modelValue']('');
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle();
    const allFilter = JSON.stringify(
      calls.filter((c) => c.path === 'reporting/query').at(-1).body.definition.filter,
    );
    assert.equal(allFilter.includes('manuallyCorrelated'), false);
    assert.ok(allFilter.includes('app-a'));
    correlation().props['onUpdate:modelValue']('unlinked');
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle();
    assert.ok(
      JSON.stringify(
        calls.filter((c) => c.path === 'reporting/query').at(-1).body.definition.filter,
      ).includes('"mode":"none"'),
    );
    await navigate('#accounts?identityId=person-b');
    assert.ok(
      JSON.stringify(
        calls.filter((c) => c.path === 'reporting/query').at(-1).body.definition.filter,
      ).includes('person-b'),
    );
    assert.equal(root.textContent.includes('Manually correlated'), true);
  } finally {
    app.unmount();
  }
});

test('workgroups reuse reporting and preserve query and page through member management and creation', async () => {
  const navigate = browser('#workgroups?search=Owners&offset=25');
  const calls = [];
  const group = {
    id: 'group-a',
    name: 'Owners',
    description: 'Review team',
    version: 3,
    memberCount: 100000,
  };
  const { app, root } = mount(Workgroups, async (path, body, method) => {
    calls.push({ path, body, method });
    if (path === 'reporting/catalog')
      return {
        workgroups: {
          label: 'Workgroups',
          fields: [{ key: 'name', label: 'Name', type: 'string', operators: [] }],
          relations: { members: { target: 'identities', label: 'Members', many: true } },
        },
        identities: { label: 'Identities', fields: [], relations: {} },
      };
    if (path === 'reports') return [];
    if (path === 'reporting/validate') return { definition: body.definition, expression: 'true' };
    if (path === 'reporting/query')
      return {
        items: [{ id: group.id, values: { name: group.name } }],
        columns: [{ key: 'name', label: 'Name' }],
        total: 100,
        offset: body.offset,
        limit: 25,
        executedAt: new Date().toISOString(),
      };
    if (path === 'workgroups/group-a') return group;
    if (path === 'workgroups' && method === 'POST') return { ...group, id: 'created' };
    if (path.includes('/members?')) return { items: [], total: 0, offset: 0 };
    throw Error('Unexpected request: ' + path);
  });
  try {
    await settle();
    const query = calls.find((c) => c.path === 'reporting/query').body;
    assert.equal(query.definition.dataset, 'workgroups');
    assert.equal(query.offset, 25);
    assert.deepEqual(query.definition.columns, ['name', 'description', 'members.count']);
    assert.ok(JSON.stringify(query.definition.filter).includes('Owners'));
    assert.equal(
      calls.some((c) => c.path.startsWith('workgroups/directory')),
      false,
    );
    const link = flatten(root).find((n) => n.tag === 'a' && n.textContent === 'Owners');
    assert.ok(link.props.href.startsWith('#workgroups/group-a?search='));
    const returnHash = link.props.href.replace('/group-a?', '?');
    await navigate(link.props.href);
    assert.ok(root.textContent.includes('Manage Owners'));
    assert.ok(root.textContent.includes('100,000'));
    const back = flatten(root).find(
      (n) => n.tag === 'button' && n.textContent.includes('All workgroups'),
    );
    back.props.onClick();
    assert.equal(location.hash, returnHash);
    await navigate(location.hash);
    assert.equal(calls.filter((c) => c.path === 'reporting/query').at(-1).body.offset, 25);
    flatten(root)
      .find((n) => n.tag === 'button' && n.textContent.includes('Create workgroup'))
      .props.onClick();
    await navigate(location.hash);
    assert.ok(root.textContent.includes('Create a workgroup'));
    flatten(root)
      .find((n) => n.tag === 'input' && n.props.maxlength === '120')
      .props['onUpdate:modelValue']('New owners');
    flatten(root)
      .find((n) => n.tag === 'form')
      .props.onSubmit({ preventDefault() {} });
    await settle();
    const write = calls.find((c) => c.method === 'POST' && c.path === 'workgroups');
    assert.equal(write.body.name, 'New owners');
    assert.ok(location.hash.startsWith('#workgroups/created?search='));
  } finally {
    app.unmount();
  }
});

test('legacy advanced directory links redirect to reports without changing definitions', async () => {
  for (const dataset of ['accounts', 'workgroups']) {
    const definition = {
      version: 1,
      dataset,
      filter: { kind: 'condition', field: 'id', op: 'eq', value: 'original' },
      columns: ['id'],
      groups: [],
      measures: [],
      order: [],
    };
    browser('#' + dataset + '?' + new URLSearchParams({ query: JSON.stringify(definition) }));
    const calls = [];
    const { app } = mount(dataset === 'accounts' ? Accounts : Workgroups, async (path) => {
      calls.push(path);
      return [];
    });
    try {
      await settle();
      assert.ok(location.hash.startsWith('#reports?'));
      assert.deepEqual(
        JSON.parse(new URLSearchParams(location.hash.split('?')[1]).get('query')),
        definition,
      );
      assert.equal(calls.includes('reporting/query'), false);
    } finally {
      app.unmount();
    }
  }
});

test('entitlement directory loads bounded application pages and opens details independently while retaining the return context', async () => {
  const navigate = browser('#entitlements?applicationId=app-a&search=admin&offset=50');
  const calls = [];
  const { app, root } = mount(Entitlements, async (path) => {
    calls.push(path);
    if (path === 'identities/options') return { applications: [{ id: 'app-a', name: 'Mail' }] };
    if (path.includes('/members?')) return { items: [], total: 0, offset: 0 };
    const params = new URLSearchParams(path.split('?')[1]);
    return {
      items: [
        {
          id: 'entitlement-a',
          name: 'Admins',
          applicationId: 'app-a',
          memberCount: 0,
          status: 'active',
          kind: 'group',
          attributes: {},
        },
      ],
      total: params.has('id') ? 1 : 100,
      offset: Number(params.get('offset')),
    };
  });
  try {
    await settle();
    assert.ok(
      calls.some(
        (path) =>
          path.includes('offset=50') &&
          path.includes('applicationId=app-a') &&
          path.includes('search=admin'),
      ),
    );
    const link = flatten(root).find((node) => node.tag === 'a' && node.textContent === 'Admins');
    assert.equal(
      link.props.href,
      '#entitlements/entitlement-a?applicationId=app-a&search=admin&offset=50',
    );
    await navigate(link.props.href);
    assert.ok(calls.some((path) => path === 'applications/entitlements?offset=0&id=entitlement-a'));
    const back = flatten(root).find(
      (node) => node.tag === 'button' && node.textContent.includes('Back to entitlements'),
    );
    back.props.onClick();
    assert.equal(location.hash, '#entitlements?applicationId=app-a&search=admin&offset=50');
    await navigate(location.hash);
    assert.ok(calls.at(-1).includes('offset=50'));
  } finally {
    app.unmount();
  }
});

const account = {
  id: 'account-a',
  username: 'alice',
  externalId: 'external-a',
  kind: 'person',
  accountType: 'user',
  accountTypeLabel: 'User account',
  status: 'active',
  version: 3,
  identityId: 'person-old',
  identity: { id: 'person-old', displayName: 'Alice Old', email: 'old@example.test' },
  application: { id: 'app-a', name: 'Mail' },
  lastObservedAt: null,
  attributes: { enabled: false, loginCount: 0, profile: { department: 'Sales' } },
};
const findButton = (root, text) =>
  flatten(root).find((node) => node.tag === 'button' && node.textContent.trim() === text);

test('account details load independently, render attributes and preserve the filtered return page', async () => {
  const navigate = browser('#accounts/account-a?applicationId=app-a&correlation=linked&offset=25');
  const calls = [];
  const { app, root } = mount(Accounts, async (path) => {
    calls.push(path);
    if (path === 'identities/options') return { applications: [] };
    if (path.startsWith('accounts/account-a/entitlements?'))
      return {
        items: [
          {
            id: 'right-a',
            name: 'Invoice reader',
            status: 'active',
            source: 'aggregation',
            observedAt: null,
          },
        ],
        total: 1,
        offset: 0,
      };
    const query = new URLSearchParams(path.split('?')[1]);
    return {
      items: [account],
      total: query.has('id') ? 1 : 60,
      offset: Number(query.get('offset')),
    };
  });
  try {
    await settle();
    assert.equal(
      flatten(root).some((node) => node.tag === 'details'),
      false,
    );
    assert.ok(calls.includes('accounts?offset=0&limit=25&id=account-a'));
    assert.ok(calls.includes('accounts/account-a/entitlements?search=&offset=0&limit=25'));
    assert.ok(
      flatten(root).some(
        (node) =>
          node.tag === 'a' &&
          node.props.href === '#entitlements/right-a' &&
          node.textContent === 'Invoice reader',
      ),
    );
    assert.equal(
      flatten(root).some((node) => node.tag === 'table'),
      true,
    );
    assert.ok(root.textContent.includes('Account attributes'));
    assert.ok(root.textContent.includes('false'));
    assert.ok(root.textContent.includes('loginCount0'));
    const back = flatten(root).find(
      (node) => node.tag === 'a' && node.textContent.includes('Back to accounts'),
    );
    assert.equal(back.props.href, '#accounts?applicationId=app-a&correlation=linked&offset=25');
  } finally {
    app.unmount();
  }
});

test('identity changes open a modal for the chosen account and preserve version checks and failed selections', async () => {
  browser('#accounts/account-a');
  const writes = [];
  let rejectSave = true;
  const { app, root } = mount(Accounts, async (path, body, method) => {
    if (method === 'PUT') {
      writes.push({ path, body });
      if (rejectSave) throw new Error('Account changed; reload before saving');
      return {};
    }
    if (path === 'identities/options') return { applications: [] };
    return { items: [account], total: 1, offset: 0 };
  });
  try {
    await settle();
    await findButton(root, 'Change identity').props.onClick();
    await settle();
    let dialog = flatten(root).find((node) => node.tag === 'dialog');
    assert.equal(dialog.props.open, true);
    assert.ok(dialog.textContent.includes('alice'));
    assert.ok(dialog.textContent.includes('Alice Old'));
    assert.equal(findButton(root, 'Save identity link').props.disabled, true);
    findButton(root, 'Pick replacement identity').props.onClick();
    await settle();
    assert.equal(findButton(root, 'Save identity link').props.disabled, false);
    await findButton(root, 'Save identity link').props.onClick();
    await settle();
    assert.ok(root.textContent.includes('Account changed; reload before saving'));
    assert.ok(flatten(root).some((node) => node.tag === 'dialog'));
    rejectSave = false;
    await findButton(root, 'Save identity link').props.onClick();
    await settle();
    assert.deepEqual(writes[0], {
      path: 'accounts/account-a/correlation',
      body: { identityId: 'person-new', version: 3 },
    });
    assert.equal(
      flatten(root).some((node) => node.tag === 'dialog'),
      false,
    );
    assert.ok(root.textContent.includes('Identity link saved for alice.'));
    await findButton(root, 'Change identity').props.onClick();
    await settle();
    findButton(root, 'Cancel').props.onClick();
    await settle();
    assert.equal(writes.length, 2);
    assert.equal(
      flatten(root).some((node) => node.tag === 'dialog'),
      false,
    );
  } finally {
    app.unmount();
  }
});

test('a direct account URL shows a recoverable error or missing-account message without the listing', async () => {
  browser('#accounts/missing');
  let fail = true;
  const { app, root } = mount(Accounts, async (path) => {
    if (path === 'identities/options') return { applications: [] };
    if (fail) throw new Error('Unable to load this account');
    return { items: [], total: 0, offset: 0 };
  });
  try {
    await settle();
    assert.ok(root.textContent.includes('Unable to load this account'));
    fail = false;
    await findButton(root, 'Retry').props.onClick();
    await settle();
    assert.ok(root.textContent.includes('This account could not be found.'));
    assert.equal(
      flatten(root).some((node) => node.tag === 'table'),
      false,
    );
  } finally {
    app.unmount();
  }
});

test('manual account filter survives navigation and reset confirms, reports errors, and reloads the directory', async () => {
  browser('#accounts/account-manual?correlation=manual');
  const calls = [];
  let failed = true;
  let reset = false;
  const account = {
    id: 'account-manual',
    username: 'Alice',
    externalId: 'alice',
    accountType: 'user',
    status: 'active',
    kind: 'personal',
    version: 7,
    identityId: 'person-a',
    manuallyCorrelated: true,
    lastObservedAt: null,
    attributes: {},
    application: { id: 'app-a', name: 'Mail' },
    identity: { id: 'person-a', displayName: 'Alice', email: null },
  };
  const { app, root } = mount(Accounts, async (path, body, method) => {
    calls.push({ path, body, method });
    if (path === 'identities/options') return { applications: [] };
    if (method === 'PUT') {
      if (failed) throw new Error('Account changed; reload before saving');
      reset = true;
      return { ...account, identityId: null, manuallyCorrelated: false };
    }
    return { items: reset ? [] : [account], total: reset ? 0 : 1, offset: 0 };
  });
  const buttons = (label) =>
    flatten(root).filter((n) => n.tag === 'button' && n.textContent.trim() === label);
  try {
    await settle();
    assert.ok(calls.some((c) => c.path.includes('id=account-manual')));
    assert.ok(
      flatten(root).some((n) => n.tag === 'span' && n.textContent === 'Manually correlated'),
    );
    buttons('Reset manual correlation')[0].props.onClick();
    await settle();
    assert.equal(calls.filter((c) => c.method === 'PUT').length, 0);
    assert.ok(root.textContent.includes('next account aggregation'));
    buttons('Reset correlation')[0].props.onClick();
    await settle();
    assert.ok(root.textContent.includes('Account changed; reload before saving'));
    assert.deepEqual(
      calls.find((c) => c.method === 'PUT'),
      {
        path: 'accounts/account-manual/correlation',
        body: { identityId: null, version: 7 },
        method: 'PUT',
      },
    );
    failed = false;
    buttons('Reset correlation')[0].props.onClick();
    await settle();
    assert.ok(root.textContent.includes('now uncorrelated'));
    assert.ok(root.textContent.includes('could not be found'));
    assert.ok(calls.at(-1).path.includes('id=account-manual'));
  } finally {
    app.unmount();
  }
});

test('reset is available only for manually correlated accounts in directory and details', async () => {
  for (const detail of [true]) {
    for (const manual of [false, true]) {
      browser(detail ? '#accounts/account-one' : '#accounts');
      const account = {
        id: 'account-one',
        username: 'Alice',
        externalId: 'alice',
        accountType: 'user',
        status: 'active',
        kind: 'personal',
        version: 1,
        identityId: 'person-a',
        manuallyCorrelated: manual,
        attributes: {},
        lastObservedAt: null,
        application: { id: 'app-a', name: 'Mail' },
        identity: { id: 'person-a', displayName: 'Alice', email: null },
      };
      const { app, root } = mount(Accounts, async (path) => {
        if (path === 'identities/options') return { applications: [] };
        if (path.startsWith('internal-access/')) return { items: [], tags: [], total: 0 };
        return { items: [account], total: 1, offset: 0 };
      });
      try {
        await settle();
        const resetButtons = flatten(root).filter(
          (n) => n.tag === 'button' && n.textContent.trim().startsWith('Reset'),
        );
        assert.equal(resetButtons.length, manual ? 1 : 0, `details=${detail}, manual=${manual}`);
      } finally {
        app.unmount();
      }
    }
  }
});

test('request insight restores server filters and shows decisions, pending people and future workflow steps', async () => {
  const navigate = browser('#request-insight?search=Alice&status=pending&action=grant&offset=25');
  const calls = [];
  const { app, root } = mount(RequestInsight, async (path, body) => {
    calls.push({ path, body });
    if (path === 'reporting/query')
      return {
        items: [
          {
            id: 'item-a',
            values: {
              requestId: 'request-a',
              requesterName: 'Requester Alice',
              requesterEmail: 'alice@example.test',
              recipientName: 'Recipient Bob',
              recipientEmail: 'bob@example.test',
              targetName: 'Finance role',
              targetType: 'role',
              'detail.status': 'pending',
              'detail.createdAt': '2026-10-26T12:00:00Z',
              action: 'grant',
              status: 'pending',
              'items.count': 1,
              createdAt: '2026-10-26T12:00:00Z',
            },
          },
          {
            id: 'item-b',
            values: {
              requestId: 'request-a',
              requesterName: 'Requester Alice',
              recipientName: 'Recipient Carol',
              targetName: 'Payroll · Administrators',
              targetType: 'authorization',
              action: 'remove',
              status: 'approved',
              'detail.status': 'partial',
              'detail.createdAt': '2026-10-26T12:00:00Z',
            },
          },
        ],
        total: 27,
        offset: 25,
        limit: 25,
      };
    return {
      id: 'request-a',
      requesterName: 'Requester Alice',
      requesterEmail: 'alice@example.test',
      requesterIdentityId: 'alice',
      status: 'pending',
      action: 'grant',
      createdAt: '2026-10-26T12:00:00Z',
      comment: 'Business need',
      referenceNames: {},
      items: [
        {
          id: 'item-a',
          identityName: 'Recipient Bob',
          identityEmail: 'bob@example.test',
          identityId: 'bob',
          targetName: 'Finance role',
          targetType: 'role',
          targetId: 'role-a',
          action: 'grant',
          status: 'pending',
          workflowId: 'workflow-a',
          currentStep: 1,
          workflowSteps: [
            { type: 'approval', mode: 'serial', approvers: [] },
            { type: 'approval', mode: 'serial', approvers: [] },
            { type: 'approval', mode: 'serial', approvers: [{ type: 'manager' }] },
          ],
          approvals: [
            {
              id: 'decision-a',
              stepIndex: 0,
              approverName: 'Reviewer Carol',
              status: 'approved',
              decidedAt: '2026-10-26T12:30:00Z',
              comment: 'Checked business need',
            },
            { id: 'decision-b', stepIndex: 1, approverName: 'Reviewer Dan', status: 'pending' },
          ],
          fulfillment: [],
        },
      ],
    };
  });
  try {
    await settle();
    assert.equal(calls[0].body.offset, 25);
    assert.equal(calls[0].body.limit, 25);
    assert.equal(calls[0].body.definition.dataset, 'requestItems');
    assert.equal(calls[0].body.definition.detail.path, 'request');
    assert.ok(calls[0].body.definition.columns.includes('recipientName'));
    assert.ok(calls[0].body.definition.columns.includes('targetName'));
    for (const text of [
      'Requested by',
      'Requested access',
      'Requested for',
      'Requester Alice',
      'alice@example.test',
      'Recipient Bob',
      'bob@example.test',
      'Finance role',
    ])
      assert.ok(root.textContent.includes(text), text);
    const headers = flatten(root)
      .filter((n) => n.tag === 'th')
      .map((n) => n.textContent);
    assert.deepEqual(headers.slice(0, 3), ['Requested for', 'Requested access', 'Requested by']);
    const row = flatten(root).find((n) => n.tag === 'tr' && n.textContent.includes('Finance role'));
    assert.ok(row.textContent.includes('Recipient Bob'));
    assert.ok(!row.textContent.includes('Recipient Carol'));
    const secondRow = flatten(root).find(
      (n) => n.tag === 'tr' && n.textContent.includes('Payroll · Administrators'),
    );
    assert.ok(secondRow.textContent.includes('Recipient Carol'));
    assert.ok(!secondRow.textContent.includes('Recipient Bob'));
    assert.ok(secondRow.textContent.includes('Remove access'));
    const requestButton = flatten(row).find((n) => n.tag === 'button');
    requestButton.props.onClick();
    assert.ok(location.hash.includes('id=request-a'));
    assert.ok(!location.hash.includes('id=item-a'));
    assert.ok(JSON.stringify(calls[0].body.definition.filter).includes('Alice'));
    assert.ok(root.textContent.includes('Requester Alice'));
    await navigate(
      '#request-insight?search=Alice&status=pending&action=grant&offset=25&id=request-a',
    );
    assert.equal(calls.at(-1).path, 'access-request-admin/requests/request-a');
    for (const text of [
      'Recipient Bob',
      'Finance role',
      'Reviewer Carol',
      'Checked business need',
      'Reviewer Dan',
      'pending',
      'Upcoming',
      'Recipient’s manager',
      'No provisioning operations recorded.',
    ])
      assert.ok(root.textContent.includes(text), text);
    assert.equal(
      flatten(root).filter(
        (n) => n.tag === 'button' && ['Approve', 'Reject'].includes(n.textContent.trim()),
      ).length,
      0,
    );
    assert.ok(
      flatten(root).some(
        (n) => n.tag === 'a' && n.props.href === '#access-approvals?id=decision-a',
      ),
    );
    assert.ok(
      flatten(root).some(
        (n) => n.tag === 'a' && n.props.href === '#access-approvals?id=decision-b',
      ),
    );
    findButton(root, 'Back to requests').props.onClick();
    assert.equal(
      location.hash,
      '#request-insight?search=Alice&status=pending&action=grant&offset=25',
    );
    await navigate(location.hash);
    assert.equal(calls.at(-1).body.offset, 25);
  } finally {
    app.unmount();
  }
});

for (const view of ['requests', 'approvals'])
  test(`${view} clearly labels requester, access, recipient and request context`, async () => {
    browser(view === 'requests' ? '#access-requests' : '#access-approvals');
    const record = {
      id: 'request-a',
      requestId: 'request-a',
      action: 'remove',
      requesterName: 'Alice Requester',
      requesterIdentityId: 'requester-alice',
      requesterEmail: 'alice@example.test',
      createdAt: '2026-10-26T12:00:00Z',
      status: 'pending',
      comment: 'Temporary access ended',
      items: [
        {
          id: 'item-a',
          identityName: 'Bob Recipient',
          identityEmail: 'bob@example.test',
          targetName: 'Payroll · Administrators',
          targetType: 'authorization',
          targetId: 'entitlement-a',
          action: 'remove',
          status: 'pending',
          approvals: [
            {
              id: 'approval-a',
              approverName: 'Carol Reviewer',
              approverIdentityId: 'reviewer-carol',
              stepIndex: 0,
              status: 'pending',
              comment: null,
            },
          ],
          fulfillment: [],
        },
      ],
    };
    const { app, root } = mount(
      AccessRequests,
      async (path) => {
        if (path === 'access-requests/catalog?includeItems=false')
          return { allowSelf: false, requester: { id: 'alice', displayName: 'Alice Requester' } };
        if (path === 'access-requests/mine' || path === 'access-requests/approvals')
          return [record];
        if (path.startsWith('access-requests/approval-queue?'))
          return { items: [record], total: 1, pending: 1 };
        throw new Error(`Unexpected request ${path}`);
      },
      { view, isAdmin: false },
    );
    try {
      await settle();
      if (view === 'requests') {
        findButton(root, 'My requests').props.onClick();
        await settle();
      }
      for (const text of [
        'Requested by',
        'Alice Requester',
        'alice@example.test',
        'Requested access',
        'Payroll · Administrators',
        'Requested for',
        'Bob Recipient',
        'bob@example.test',
        'Remove access',
        'Approval status',
        'Temporary access ended',
      ])
        assert.ok(root.textContent.includes(text), text);
      const summary = flatten(root).find(
        (n) => n.tag === 'dl' && n.textContent.includes('Bob Recipient'),
      );
      assert.ok(
        summary.textContent.indexOf('Requested for') <
          summary.textContent.indexOf('Requested access'),
      );
      assert.ok(
        summary.textContent.indexOf('Requested access') <
          summary.textContent.indexOf('Requested by'),
      );
      if (view === 'requests') {
        assert.ok(root.textContent.includes('Approval history'));
        assert.ok(root.textContent.includes('You do not have access to this approval item'));
        assert.ok(
          flatten(root).some(
            (n) => n.tag === 'a' && n.props.href === '#access-approvals?id=approval-a',
          ),
        );
      }
    } finally {
      app.unmount();
    }
  });

test('approval links warn when access is denied and allow administrator inspection without decision controls', async () => {
  const navigate = browser('#access-approvals?id=denied');
  const calls = [];
  let actionable = false;
  const { app, root } = mount(
    AccessRequests,
    async (path, body) => {
      calls.push({ path, body });
      if (path === 'access-requests/approvals/denied')
        throw Error(
          'You do not have access to this approval item. Only its assigned approver and tenant administrators can view it.',
        );
      if (path === 'access-requests/approvals/known/decision') {
        actionable = false;
        return {};
      }
      if (path === 'access-requests/approvals/known')
        return {
          id: 'known',
          requestId: 'request-known',
          canDecide: actionable,
          action: 'grant',
          status: 'pending',
          createdAt: '2026-10-26T12:00:00Z',
          requesterName: 'Alice',
          items: [
            {
              id: 'item',
              identityName: 'Bob',
              targetName: 'Finance role',
              targetType: 'role',
              targetId: 'role',
              action: 'grant',
              status: 'pending',
              approvals: [
                {
                  id: 'known',
                  approverName: 'Carol',
                  stepIndex: 0,
                  status: actionable ? 'pending' : 'approved',
                  comment: actionable ? null : 'Reviewed business need',
                  decidedAt: actionable ? null : '2026-10-26T13:00:00Z',
                },
              ],
            },
          ],
        };
      if (path === 'access-requests/approvals') return [];
      if (path.startsWith('access-requests/approval-queue?'))
        return { items: [], total: 0, pending: 0 };
      throw Error(path);
    },
    { view: 'approvals', isAdmin: true },
  );
  try {
    await settle();
    assert.ok(root.textContent.includes('You do not have access to this approval item'));
    assert.ok(
      flatten(root).some(
        (n) => n.props.role === 'alert' && n.props.class.includes('alert-warning'),
      ),
    );
    assert.equal(root.textContent.includes('No pending approvals'), false);
    await navigate('#access-approvals?id=known');
    assert.ok(root.textContent.includes('Reviewed business need'));
    assert.ok(root.textContent.includes('read-only'));
    assert.equal(
      flatten(root).some((n) => n.tag === 'button' && n.textContent.trim() === 'Approve'),
      false,
    );
    actionable = true;
    await navigate('#access-approvals?id=known');
    assert.ok(flatten(root).some((n) => n.tag === 'button' && n.textContent.trim() === 'Approve'));
    await findButton(root, 'Approve').props.onClick();
    await settle();
    assert.deepEqual(calls.find((c) => c.path.endsWith('/decision')).body, {
      decision: 'approve',
      comment: '',
    });
    assert.ok(root.textContent.includes('Approval recorded'));
    assert.equal(
      flatten(root).some((n) => n.tag === 'button' && n.textContent.trim() === 'Approve'),
      false,
    );
    await navigate('#access-approvals');
    assert.ok(root.textContent.includes('No pending approvals'));
  } finally {
    app.unmount();
  }
});

test('application directory renders a paged list and opens application details', async () => {
  const navigate = browser('#applications');
  const calls = [];
  const application = {
    id: 'app-a',
    name: 'Directory target',
    status: 'active',
    connectorType: 'csv',
    connectorConfig: {},
    accountSchema: [
      {
        accountType: 'user',
        attributes: [
          {
            path: ['attributes', 'draftField'],
            label: 'Draft field',
            dataType: 'string',
            multiValued: false,
          },
        ],
      },
    ],
    correlationConfig: { mode: 'disabled' },
    authoritativeSource: null,
    missingAccountAction: 'keep',
  };
  const { app, root } = mount(Applications, async (path, body, method) => {
    calls.push(path);
    if (path === 'applications/app-a' && method === 'PUT') {
      Object.assign(application, { ...body, version: 2 });
      return application;
    }
    if (path === 'identity-configuration/types') return [];
    if (path.includes('/inventory')) return { accountCount: 0, authorizationCount: 0, runs: [] };
    if (path.includes('/provisioning/policy'))
      return {
        policy: {
          defaultAccountType: 'user',
          accountPolicies: [],
          lifecyclePolicies: [],
          attributeSyncPolicies: [],
        },
        version: 1,
      };
    if (path.includes('/provisioning/operations')) return [];
    if (path.startsWith('applications?')) return { items: [application], total: 25 };
    throw new Error(`Unexpected request: ${path}`);
  });
  try {
    await settle();
    assert.match(root.textContent, /Directory target/);
    assert.doesNotMatch(root.textContent, /Request failed|not defined|Cannot access/);
    const next = flatten(root).find(
      (node) => node.tag === 'button' && node.textContent.trim() === 'Next',
    );
    assert.equal(next.props.disabled, false);
    next.props.onClick();
    await settle();
    assert.ok(calls.some((path) => path.startsWith('applications?offset=24')));
    await navigate('#applications/app-a');
    assert.ok(calls.some((path) => path.includes('app-a/inventory')));
    const tabs = () =>
      flatten(root).find(
        (node) => node.tag === 'nav' && node.props['aria-label'] === 'Application sections',
      );
    const tab = (name) =>
      flatten(tabs()).find((node) => node.tag === 'button' && node.textContent.trim() === name);
    assert.deepEqual(
      flatten(tabs())
        .filter((node) => node.tag === 'button')
        .map((node) => node.textContent.trim()),
      [
        'connection',
        'account schema',
        'operations',
        'provisioning policies',
        'general',
        'identity source',
        'correlation',
        'import policy',
        'data',
        'imports',
      ],
    );
    assert.ok(
      !flatten(root).some(
        (node) => node.tag === 'button' && node.textContent.trim() === 'Configure',
      ),
    );
    assert.equal(tab('connection').props['aria-pressed'], true);
    tab('data').props.onClick();
    await settle();
    assert.ok(root.textContent.includes('View accounts'));
    assert.equal(tab('data').props['aria-pressed'], true);
    tab('general').props.onClick();
    await settle();
    const nameInput = () =>
      flatten(
        flatten(root).find(
          (node) => node.tag === 'label' && node.textContent.trim().startsWith('Name'),
        ),
      ).find((node) => node.tag === 'input');
    assert.equal(nameInput().value, 'Directory target');
    nameInput().value = 'Unsaved application name';
    nameInput().listeners.input({ target: nameInput() });
    await settle();
    tab('imports').props.onClick();
    await settle();
    assert.ok(root.textContent.includes('Import accounts and access'));
    tab('general').props.onClick();
    await settle();
    assert.equal(nameInput().value, 'Unsaved application name');
    assert.equal(tab('general').props['aria-pressed'], true);
    tab('import policy').props.onClick();
    await settle();
    const missingPolicy = flatten(root).find(
      (node) => node.tag === 'select' && node.textContent.includes('Remove missing accounts'),
    );
    missingPolicy.props['onUpdate:modelValue']('delete');
    await settle();
    const limit = flatten(root).find(
      (node) => node.tag === 'input' && node.props.placeholder === 'No limit',
    );
    limit.props['onUpdate:modelValue']('25');
    await settle();
    tab('general').props.onClick();
    await settle();
    const form = flatten(root).find((node) => node.tag === 'form');
    form.checkValidity = () => true;
    await form.props.onSubmit({ preventDefault() {} });
    await settle();
    assert.equal(application.missingAccountAction, 'delete');
    assert.equal(application.missingAccountThresholdPercent, 25);
    assert.equal(application.name, 'Unsaved application name');
    assert.equal(tab('general').props['aria-pressed'], true);
    assert.ok(root.textContent.includes('Application configuration saved.'));
    await navigate('#applications/app-a/edit');
    assert.equal(tab('connection').props['aria-pressed'], true);
    tab('general').props.onClick();
    await settle();
    assert.equal(nameInput().value, 'Unsaved application name');
    tab('provisioning policies').props.onClick();
    await settle();
    findButton(root, 'Add field mapping').props.onClick();
    await settle();
    findButton(root, 'Choose attribute').props.onClick();
    await settle();
    findButton(root, 'Draft field (draftField)').props.onClick();
    await settle();
    const policyReads = calls.filter((path) => path.includes('/provisioning/policy')).length;
    tab('data').props.onClick();
    await settle();
    tab('provisioning policies').props.onClick();
    await settle();
    assert.ok(root.textContent.includes('draftField'));
    assert.equal(calls.filter((path) => path.includes('/provisioning/policy')).length, policyReads);
  } finally {
    app.unmount();
  }
});

test('application directory consumes the shared JSON client paged response', async () => {
  browser('#applications');
  const queries = [];
  const request = createApiClient(async (target, body) => {
    if (target.startsWith('/api/v1/applications?')) {
      const query = Object.fromEntries(new URL(target, 'https://example.test').searchParams);
      queries.push(query);
      return {
        items: [
          {
            id: 'app-a',
            name: 'JSON directory target',
            status: 'active',
            connectorType: 'csv',
            connectorConfig: {},
            correlationConfig: { mode: 'disabled' },
            authoritativeSource: null,
          },
        ],
        total: 25,
        offset: Number(query.offset),
        limit: 24,
      };
    }
    if (target === '/api/v1/identity-configuration/types') return [];
    throw new Error(`Unexpected API request: ${target}`);
  });
  const { app, root } = mount(Applications, request);
  try {
    await settle();
    assert.match(root.textContent, /JSON directory target/);
    assert.deepEqual(queries[0], {
      offset: '0',
      search: '',
    });
    const next = flatten(root).find(
      (node) => node.tag === 'button' && node.textContent.trim() === 'Next',
    );
    next.props.onClick();
    await settle();
    assert.deepEqual(queries.at(-1), {
      offset: '24',
      search: '',
    });
  } finally {
    app.unmount();
  }
});

test('lifecycle administration edits transitions and preserves provisioning mappings with optimistic versioning', async () => {
  browser('#lifecycle');
  const initial = {
    defaultAccountType: 'user',
    accountPolicies: [
      {
        accountType: 'user',
        enabled: true,
        mappings: {
          update: [
            { target: 'displayName', sourcePath: ['identity', 'displayName'], transforms: [] },
          ],
        },
      },
    ],
    lifecyclePolicies: [
      {
        identityType: 'human',
        accountType: 'user',
        enabled: true,
        rules: [{ fromStatus: 'active', toStatus: 'inactive', action: 'disable' }],
      },
    ],
    attributeSyncPolicies: [
      { identityType: 'human', accountType: 'user', mappings: [], requiredAttributes: [] },
    ],
  };
  const writes = [];
  const { app, root } = mount(Lifecycle, async (path, body, method) => {
    if (path === 'identity-configuration/types')
      return [
        {
          key: 'human',
          displayName: 'People',
          statuses: ['active', 'inactive', 'archived'],
          version: 1,
        },
      ];
    if (path.startsWith('applications?'))
      return {
        items: [{ id: 'app', name: 'Directory', connectorType: 'scim', connectorConfig: {} }],
        total: 1,
      };
    if (path === 'applications/app/provisioning/policy') {
      if (method === 'PUT') {
        writes.push(body);
        return { policy: body.policy, version: 8 };
      }
      return { policy: initial, version: 7 };
    }
    throw new Error(`Unexpected request ${path}`);
  });
  const click = async (text) => {
    const button = flatten(root).find(
      (node) => node.tag === 'button' && node.textContent.trim().startsWith(text),
    );
    assert.ok(button, text);
    button.props.onClick();
    await settle();
  };
  try {
    await settle();
    await click('Configure account actions');
    assert.doesNotMatch(root.textContent, /could not be cloned|Request failed/);
    assert.match(root.textContent, /From status/);
    await click('Remove rule');
    const form = flatten(root).find((node) => node.tag === 'form');
    await form.props.onSubmit({ preventDefault() {} });
    await settle();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].version, 7);
    assert.deepEqual(writes[0].policy.lifecyclePolicies[0].rules, []);
    assert.deepEqual(writes[0].policy.accountPolicies, initial.accountPolicies);
    assert.deepEqual(writes[0].policy.attributeSyncPolicies, initial.attributeSyncPolicies);
    assert.equal(writes[0].policy.accountPolicies[0].enabled, true);
    assert.match(root.textContent, /Lifecycle rules saved/);
  } finally {
    app.unmount();
  }
});

test('account type policy tabs include unconfigured types and preserve independent drafts and the account default', async () => {
  browser('#applications/app');
  const target = {
    id: 'app',
    name: 'Directory',
    status: 'active',
    connectorType: 'csv',
    version: 1,
    connectorConfig: {
      objectTypes: {
        accounts: [
          { key: 'user', label: 'Regular accounts' },
          { key: 'admin', label: 'Administrative accounts' },
          { key: 'service', label: 'Service accounts' },
        ],
        entitlements: [{ key: 'group', label: 'Groups' }],
      },
    },
    accountSchema: [],
    correlationConfig: { mode: 'disabled' },
    authoritativeSource: null,
    missingAccountAction: 'keep',
  };
  let configuration = {
    defaultAccountType: 'user',
    accountPolicies: [
      {
        accountType: 'user',
        enabled: false,
        mappings: {
          update: [
            { target: 'regularName', sourcePath: ['identity', 'displayName'], transforms: [] },
          ],
        },
      },
      {
        accountType: 'admin',
        enabled: false,
        mappings: {
          update: [
            { target: 'adminName', sourcePath: ['identity', 'displayName'], transforms: [] },
          ],
        },
      },
    ],
    lifecyclePolicies: [{ identityType: 'human', accountType: 'user', enabled: false, rules: [] }],
    attributeSyncPolicies: [
      { identityType: 'human', accountType: 'user', mappings: [], requiredAttributes: [] },
    ],
  };
  const writes = [];
  const { app, root } = mount(Applications, async (path, body, method) => {
    if (path === 'identity-configuration/types')
      return [{ key: 'human', displayName: 'People', statuses: ['active', 'inactive'] }];
    if (path.endsWith('/attributes')) return [];
    if (path.startsWith('applications?')) return { items: [target], total: 1 };
    if (path.includes('/inventory')) return { accountCount: 0, authorizationCount: 0, runs: [] };
    if (path.includes('/provisioning/operations')) return [];
    if (path.includes('/provisioning/policy')) {
      if (method === 'PUT') {
        writes.push(body);
        configuration = body.policy;
      }
      return { policy: configuration, version: writes.length ? 2 : 1 };
    }
    throw new Error(`Unexpected request ${path}`);
  });
  const click = async (label) => {
    const button = flatten(root).find(
      (node) => node.tag === 'button' && node.textContent.trim().startsWith(label),
    );
    assert.ok(button, label);
    await button.props.onClick();
    await settle();
  };
  try {
    await settle();
    await settle();
    await click('provisioning policies');
    const tabs = () => flatten(root).filter((node) => node.props.role === 'tab');
    assert.equal(tabs().length, 3);
    assert.ok(tabs()[0].textContent.includes('Default'));
    assert.ok(tabs()[2].textContent.includes('Not configured'));
    assert.equal(tabs()[0].props['aria-selected'], true);
    assert.equal(tabs()[2].props.tabindex, -1);
    assert.equal(
      flatten(root).some(
        (node) => node.tag === 'button' && /^(Add|Remove) policy$/.test(node.textContent.trim()),
      ),
      false,
    );
    await click('Administrative accounts');
    assert.equal(tabs()[1].props['aria-selected'], true);
    await click('Update account');
    assert.match(root.textContent, /adminName/);
    await click('adminName');
    const requiredControl = () =>
      flatten(
        flatten(root).find(
          (node) =>
            node.tag === 'label' &&
            node.textContent.replace(/\s+/g, ' ').includes('Required for this operation'),
        ),
      ).find((node) => node.tag === 'input');
    requiredControl().props['onUpdate:modelValue'](true);
    await settle();
    await click('Regular accounts');
    await click('Update account');
    assert.match(root.textContent, /regularName/);
    assert.doesNotMatch(root.textContent, /adminName/);
    await click('Administrative accounts');
    await click('Update account');
    assert.match(root.textContent, /adminName/);
    await click('adminName');
    assert.equal(requiredControl().checked, true);
    await click('Service accounts');
    assert.match(root.textContent, /No field mappings for this action/);
    assert.match(root.textContent, /Automatic provisioning disabled/);
    await click('Administrative accounts');
    const defaultSelector = flatten(root).find(
      (node) =>
        node.tag === 'select' &&
        node.options.length === 3 &&
        node.options[0].textContent === 'Regular accounts',
    );
    defaultSelector.props['onUpdate:modelValue']('admin');
    await settle();
    await click('Save provisioning policies');
    assert.deepEqual(writes[0].policy.lifecyclePolicies, [
      { identityType: 'human', accountType: 'user', enabled: false, rules: [] },
    ]);
    assert.deepEqual(writes[0].policy.attributeSyncPolicies, [
      { identityType: 'human', accountType: 'user', mappings: [], requiredAttributes: [] },
    ]);
    assert.equal(writes[0].policy.defaultAccountType, 'admin');
    assert.equal(writes[0].policy.accountPolicies.length, 3);
    assert.equal(writes[0].policy.accountPolicies[2].accountType, 'service');
    assert.equal(writes[0].policy.accountPolicies[2].enabled, false);
    assert.deepEqual(writes[0].policy.accountPolicies[2].mappings.create, []);
    assert.equal(tabs()[1].props['aria-selected'], true);
    assert.ok(tabs()[1].textContent.includes('Default'));
    assert.equal(writes[0].policy.accountPolicies[0].mappings.update[0].target, 'regularName');
    assert.equal(writes[0].policy.accountPolicies[1].mappings.update[0].target, 'adminName');
    assert.deepEqual(writes[0].policy.accountPolicies[1].requiredAttributes.update, ['adminName']);
    assert.equal(writes[0].version, 1);
  } finally {
    app.unmount();
  }
});

test('history renders deleted objects, paginates events and opens readable version comparisons', async () => {
  browser('#history?type=accounts&objectId=account-one');
  location.pathname = '/tenant/';
  const calls = [];
  const entry = {
    sequence: '9007199254740993',
    type: 'accounts',
    objectId: 'account-one',
    operation: 'UPDATE',
    recordedAt: '2026-01-01T12:00:00Z',
    actor: 'admin',
    changeSet: '42',
  };
  const { root, app } = mount(History, async (path) => {
    calls.push(path);
    if (path === 'history/types') return [{ name: 'accounts' }];
    if (path.startsWith('history/objects?'))
      return { items: [{ id: 'account-one', label: 'Alice', deleted: true }], nextCursor: null };
    if (path.startsWith('history/events?'))
      return {
        items: [
          { ...entry, sequence: path.includes('before=') ? '9007199254740992' : entry.sequence },
        ],
        nextCursor: path.includes('before=') ? null : entry.sequence,
      };
    if (path.startsWith('history/revisions/'))
      return {
        sequence: entry.sequence,
        entity_type: 'accounts',
        entity_id: 'account-one',
        transaction_id: '42',
        actor: 'admin',
        changes: [
          {
            field: 'attributes.department',
            before: 'Sales',
            after: 'Finance',
            beforePresent: true,
            afterPresent: true,
          },
        ],
        snapshot: { attributes: { department: 'Finance' } },
      };
    throw new Error('Unexpected request ' + path);
  });
  try {
    await settle();
    assert.ok(root.textContent.includes('Alice (deleted)'));
    await findButton(root, 'Older changes').props.onClick();
    await settle();
    assert.ok(calls.some((p) => p.includes('before=9007199254740993')));
    await findButton(root, 'View change').props.onClick();
    await settle();
    assert.ok(root.textContent.includes('Sales'));
    assert.ok(root.textContent.includes('Finance'));
    assert.ok(root.textContent.includes('Change set 42'));
  } finally {
    app.unmount();
  }
});

test('identity History tab opens scoped related changes without leaving the identity and survives reload', async () => {
  const navigate = browser('#identities/person-one');
  location.pathname = '/tenant/';
  const calls = [];
  const request = async (path) => {
    calls.push(path);
    if (path === 'identities/options')
      return { types: [{ key: 'human', displayName: 'Human' }], sources: [], applications: [] };
    if (path.startsWith('identities/person-'))
      return {
        identity: {
          id: path.split('/')[1],
          displayName: path.endsWith('two') ? 'Bob' : 'Alice',
          email: 'alice@example.test',
          kind: 'human',
          status: 'active',
          attributes: {},
          version: 1,
        },
        accounts: [],
        grants: [],
        authorizations: [],
        applications: [],
        definitions: [],
        manager: null,
        provisioningOperations: [],
      };
    if (path.startsWith('history/events?'))
      return {
        items: [
          {
            sequence: '99',
            type: 'account_authorizations',
            objectId: 'edge',
            operation: 'DELETE',
            label: 'Payroll access',
            actor: 'actor-id',
            actorLabel: 'admin@example.test',
            recordedAt: '2026-01-01T12:00:00Z',
            changeSet: '1',
          },
        ],
        nextCursor: null,
      };
    throw new Error('Unexpected request ' + path);
  };
  const { root, app } = mount(Identities, request);
  try {
    await settle();
    assert.ok(!calls.some((path) => path.startsWith('history/')), 'History is lazy-loaded');
    assert.equal(findButton(root, 'View history'), undefined);
    await findButton(root, 'History').props.onClick();
    await settle();
    assert.ok(root.textContent.includes('History for Alice'));
    assert.ok(root.textContent.includes('Observed access removed'));
    assert.ok(root.textContent.includes('admin@example.test'));
    const query = new URLSearchParams(
      calls.find((path) => path.startsWith('history/events?')).split('?')[1],
    );
    assert.equal(query.get('type'), 'identities');
    assert.equal(query.get('objectId'), 'person-one');
    assert.equal(query.get('related'), 'true');
    assert.ok(location.hash.includes('#identities/person-one?tab=history'));
    assert.ok(!calls.includes('history/types'));
    assert.ok(!calls.some((path) => path.startsWith('history/objects?')));
    await navigate('#identities/person-two?tab=history');
    await settle();
    assert.ok(root.textContent.includes('History for Bob'));
    assert.ok(
      calls.some((path) => path.includes('objectId=person-two') && path.includes('related=true')),
    );
  } finally {
    app.unmount();
  }
});

test('scoped history shows errors, retries and a clear empty state without changing the identity URL', async () => {
  browser('#identities/person-one?tab=history');
  location.pathname = '/tenant/';
  let failed = true;
  const { root, app } = mount(
    ObjectHistory,
    async (path) => {
      assert.ok(path.startsWith('history/events?'));
      if (failed) throw new Error('History temporarily unavailable');
      return { items: [], nextCursor: null };
    },
    { embedded: true, objectType: 'identities', subjectId: 'person-one', subjectLabel: 'Alice' },
  );
  try {
    await settle();
    assert.ok(root.textContent.includes('History temporarily unavailable'));
    failed = false;
    await findButton(root, 'Refresh').props.onClick();
    await settle();
    assert.ok(!root.textContent.includes('History temporarily unavailable'));
    assert.ok(root.textContent.includes('No recorded changes in this view'));
    assert.equal(location.hash, '#identities/person-one?tab=history');
  } finally {
    app.unmount();
  }
});

test('single-type application provisions with its default without account type prompts or policy tabs', async () => {
  browser('#applications/app');
  const target = {
    id: 'app',
    name: 'Directory',
    status: 'active',
    connectorType: 'csv',
    version: 1,
    connectorConfig: {},
    accountSchema: [],
    correlationConfig: { mode: 'disabled' },
    authoritativeSource: null,
    missingAccountAction: 'keep',
  };
  const writes = [];
  const { app, root } = mount(Applications, async (path, body, method) => {
    if (path === 'identity-configuration/types')
      return [{ key: 'human', displayName: 'People', statuses: ['active'] }];
    if (path.endsWith('/attributes')) return [];
    if (path.startsWith('applications?')) return { items: [target], total: 1 };
    if (path.includes('/inventory')) return { accountCount: 0, authorizationCount: 0, runs: [] };
    if (path.includes('/provisioning/operations')) return [];
    if (path.includes('/provisioning/policy')) {
      if (method === 'PUT') writes.push(body);
      return {
        policy: body?.policy ?? {
          defaultAccountType: 'user',
          accountPolicies: [],
          lifecyclePolicies: [],
          attributeSyncPolicies: [],
        },
        version: 1,
      };
    }
    throw new Error(`Unexpected request ${path}`);
  });
  try {
    await settle();
    await settle();
    const click = async (label) => {
      const button = flatten(root).find(
        (node) => node.tag === 'button' && node.textContent.trim().startsWith(label),
      );
      assert.ok(button, label);
      await button.props.onClick();
      await settle();
    };
    await click('provisioning policies');
    assert.equal(flatten(root).filter((node) => node.props.role === 'tab').length, 0);
    assert.doesNotMatch(root.textContent, /Default account type/);
    assert.match(root.textContent, /Account provisioning/);
    await click('Save provisioning policies');
    assert.equal(writes[0].policy.defaultAccountType, 'user');
    assert.equal(writes[0].policy.accountPolicies.length, 1);
    assert.equal(writes[0].policy.accountPolicies[0].accountType, 'user');
  } finally {
    app.unmount();
  }
});

test('approver history shows personal decisions without decision controls and retains page context', async () => {
  const navigate = browser('#access-approvals?view=history&status=rejected&offset=25');
  const calls = [];
  const record = {
    id: 'approval-history',
    requestId: 'request-history',
    status: 'rejected',
    createdAt: '2026-10-26T12:00:00Z',
    requesterName: 'Requester',
    canDecide: false,
    items: [
      {
        id: 'item',
        identityName: 'Recipient',
        targetName: 'Finance access',
        targetType: 'authorization',
        targetId: 'access',
        action: 'grant',
        status: 'rejected',
        approvals: [
          {
            id: 'approval-history',
            approverName: 'Reviewer',
            status: 'rejected',
            stepIndex: 0,
            decidedAt: '2026-10-27T12:00:00Z',
            comment: 'No business need',
          },
        ],
      },
    ],
  };
  const { app, root } = mount(
    AccessRequests,
    async (path) => {
      calls.push(path);
      if (path.startsWith('access-requests/approval-history?'))
        return { items: [record], total: 26 };
      if (path === 'access-requests/approvals/approval-history') return record;
      throw new Error(`Unexpected path ${path}`);
    },
    { view: 'approvals', isAdmin: false },
  );
  try {
    await settle();
    assert.ok(calls[0].includes('status=rejected&offset=25'));
    for (const text of [
      'My decision history',
      'Your decision',
      'Recipient',
      'Finance access',
      'Requester',
      'No business need',
    ])
      assert.ok(root.textContent.includes(text), text);
    assert.ok(
      !flatten(root).some(
        (n) => n.tag === 'button' && ['Approve', 'Reject'].includes(n.textContent.trim()),
      ),
    );
    findButton(root, 'View approval item').props.onClick();
    assert.ok(location.hash.includes('offset=25'));
    assert.ok(location.hash.includes('id=approval-history'));
    await navigate(location.hash);
    findButton(root, '← My decision history').props.onClick();
    assert.ok(!location.hash.includes('id='));
    assert.ok(location.hash.includes('status=rejected'));
  } finally {
    app.unmount();
  }
});
