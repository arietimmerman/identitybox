import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, nextTick, reactive } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, renderer, settle } from './support/vue-host.mjs';

function nodes(vnode) {
  if (!vnode || typeof vnode !== 'object') return [];
  return [
    vnode,
    ...(vnode.component ? nodes(vnode.component.subTree) : []),
    ...(Array.isArray(vnode.children) ? vnode.children.flatMap(nodes) : []),
  ];
}
function mount(Component, request, props = {}) {
  const app = renderer.createApp({
    render: () => h(Component, { ...(request ? { request } : {}), ...props }),
  });
  app.mount(element('root'));
  return { app, find: (predicate) => nodes(app._instance.subTree).find(predicate) };
}
const Workgroups = await compile('features/workgroups/views/Workgroups.vue', {
  '/Reports.vue': 'export default { render: () => null }',
});
const Tasks = await compile('features/tasks/views/Tasks.vue', 'tasks');
const IdentitySelector = await compile(
  'shared/components/IdentitySelector.vue',
  'identity-selector',
);

const AppDialog = await compile('shared/components/AppDialog.vue', 'app-dialog');
const PlatformObjectSelector = await compile(
  'features/security/components/PlatformObjectSelector.vue',
  'platform-object-selector',
);
const IdentityProviders = await compile(
  'features/security/views/IdentityProviders.vue',
  'identity-providers',
);

const Roles = await compile('features/roles/views/Roles.vue', 'roles');

const RequestableCatalog = await compile(
  'features/access-requests/components/RequestableCatalog.vue',
  'requestable-catalog',
);
const AccessRequests = await compile(
  'features/access-requests/views/AccessRequests.vue',
  'access-requests',
);

const WorkflowBuilder = await compile(
  'features/access-requests/components/WorkflowBuilder.vue',
  'workflow-builder',
);

const IdentityConfiguration = await compile(
  'features/identities/views/IdentityConfiguration.vue',
  'identity-configuration',
);

const Applications = await compile('features/applications/views/Applications.vue', 'applications');

const Identities = await compile('features/identities/views/Identities.vue', 'identities');

const IdentityFilterEditor = await compile(
  'shared/components/IdentityFilterEditor.vue',
  'identity-filter-editor',
);
const FilterValue = await compile('shared/components/FilterValue.vue', 'filter-value');
const ReportFilter = await compile('shared/components/QueryFilter.vue', 'report-filter');
const Duties = await compile(
  'features/segregation-of-duties/views/SegregationOfDuties.vue',
  'duties',
);

const TransformPipeline = await compile(
  'shared/components/TransformPipeline.vue',
  'transform-pipeline',
);

const IdentityListSelector = await compile(
  'shared/components/IdentityListSelector.vue',
  'identity-list-selector',
);

const RoleMembers = await compile('features/roles/components/RoleMembers.vue', 'role-members');

const AccessTargetSelector = await compile(
  'features/access-requests/components/AccessTargetSelector.vue',
  'access-target-selector',
);

const ObjectTags = await compile('shared/components/ObjectTags.vue', 'object-tags');
const TagSelection = await compile('shared/components/TagSelection.vue', 'tag-selection');

function workgroupBrowser() {
  const listeners = new Set();
  globalThis.location = { hash: '#workgroups/group' };
  globalThis.history = {
    replaceState: (_state, _title, hash) => {
      location.hash = hash;
    },
  };
  globalThis.window = {
    addEventListener: (_name, fn) => listeners.add(fn),
    removeEventListener: (_name, fn) => listeners.delete(fn),
  };
  return async (hash) => {
    location.hash = hash;
    for (const fn of [...listeners]) fn();
    await settle();
  };
}
test('workgroup editing pages members and preserves staged changes without replacing unseen members', async () => {
  workgroupBrowser();
  const existing = { id: 'existing', displayName: 'Existing member', email: null };
  const later = { id: 'later', displayName: 'Later member', email: null };
  const added = { id: 'added', displayName: 'Added member', kind: 'identity' };
  const group = { id: 'group', name: 'Owners', description: '', version: 2, memberCount: 100000 };
  const writes = [],
    paths = [];
  const view = mount(Workgroups, async (path, body) => {
    paths.push(path);
    if (body) {
      writes.push(body);
      return { ...group, version: 3 };
    }
    if (path.startsWith('workgroups/directory?')) return { items: [group], total: 1, offset: 0 };
    if (path === 'workgroups/group') return group;
    if (path.startsWith('workgroups/group/members?'))
      return {
        items: path.includes('offset=50') ? [later] : [existing],
        total: 100000,
        offset: path.includes('offset=50') ? 50 : 0,
      };
    throw Error(`Unexpected path: ${path}`);
  });
  try {
    await settle();
    assert.equal(paths[0], 'workgroups/group');
    assert.equal(
      paths.some((path) => path.startsWith('workgroups/directory?')),
      false,
    );
    const picker = view.find((node) => node.type?.__name === 'IdentitySelector');
    assert.equal(picker.component.props.optionsPath, 'workgroups/group/candidates');
    picker.props.onSelect(added);
    picker.props.onSelect(added);
    await nextTick();
    view.find((node) => node.props?.['aria-label'] === 'Remove Existing member').props.onClick();
    await nextTick();
    const pager = view.find(
      (node) => node.type?.__name === 'DirectoryPager' && node.props.label === 'Member pages',
    );
    await pager.props.onPage(50);
    await settle();
    assert.ok(view.find((node) => node.type === 'strong' && node.children === 'Later member'));
    assert.ok(
      view.find((node) => node.props?.['aria-label'] === 'Undo removal of Existing member'),
    );
    view.find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    await settle();
    assert.deepEqual(writes[0].addIdentityIds, ['added']);
    assert.deepEqual(writes[0].removeIdentityIds, ['existing']);
    assert.ok(!('identityIds' in writes[0]));
    assert.equal(writes[0].version, 2);
  } finally {
    view.app.unmount();
  }
});

test('cancelling a workgroup edit discards all staged member changes', async () => {
  const navigate = workgroupBrowser();
  const group = { id: 'group', name: 'Owners', description: '', version: 2, memberCount: 1 };
  const writes = [];
  const view = mount(Workgroups, async (path, body) => {
    if (body && !path.startsWith('reporting/')) writes.push(body);
    if (path.startsWith('workgroups/directory?')) return { items: [group], total: 1, offset: 0 };
    if (path === 'workgroups/group') return group;
    return { items: [], total: 0, offset: 0 };
  });
  try {
    await settle();
    const open = () => navigate('#workgroups/group');
    await open();
    await settle();
    view
      .find((node) => node.type?.__name === 'IdentitySelector')
      .props.onSelect({ id: 'added', displayName: 'Added member', kind: 'identity' });
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Cancel')
      .props.onClick();
    await nextTick();
    await open();
    await settle();
    assert.equal(
      view.find((node) => node.props?.['aria-label'] === 'Remove Added member'),
      undefined,
    );
    assert.deepEqual(writes, []);
  } finally {
    view.app.unmount();
  }
});

test('task schedule stays tied to the selected task and closes after cancel or save', async () => {
  const writes = [];
  const result = {
    schedules: [],
    applications: [],
    aggregations: [],
    refreshes: [],
    dutyScans: [],
    identityTypes: [{ key: 'employee', displayName: 'Employee' }],
  };
  const view = mount(Tasks, async (path, body) => {
    if (body) writes.push({ path, body });
    return result;
  });
  try {
    await settle();
    const configure = () =>
      view
        .find((node) => node.type === 'button' && node.children?.trim?.() === 'Configure schedule')
        .props.onClick();
    configure();
    await nextTick();
    assert.ok(view.find((node) => node.type === 'form'));
    assert.equal(
      view.find((node) => node.type === 'select'),
      undefined,
    );
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Cancel')
      .props.onClick();
    await nextTick();
    assert.equal(
      view.find((node) => node.type === 'form'),
      undefined,
    );
    configure();
    await nextTick();
    view.find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    await settle();
    assert.equal(writes[0].path, 'tasks/schedules');
    assert.equal(writes[0].body.kind, 'duty_scan');
    assert.equal(
      view.find((node) => node.type === 'form'),
      undefined,
    );
  } finally {
    view.app.unmount();
  }
});

test('identity picker pages results, clears after adding a member, and returns focus', async () => {
  const previousDocument = globalThis.document;
  let focused = false;
  globalThis.document = {
    activeElement: {
      focus() {
        focused = true;
      },
    },
  };
  const paths = [];
  const selections = [];
  const principal = { id: 'person', displayName: 'Person', email: 'person@example.test' };
  const view = mount(
    IdentitySelector,
    async (path) => {
      paths.push(path);
      return { items: [principal], total: 51, offset: path.includes('offset=50') ? 50 : 0 };
    },
    {
      modelValue: '',
      identityType: 'contractor',
      clearOnSelect: true,
      onSelect: (value) => selections.push(value),
    },
  );
  try {
    view
      .find((node) => node.type === 'button' && node.props?.id?.endsWith('-action'))
      .props.onClick();
    await settle();
    assert.equal(paths[0], 'roles/options/identities?offset=0&identityType=contractor');
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Next')
      .props.onClick();
    await settle();
    assert.equal(paths[1], 'roles/options/identities?offset=50&identityType=contractor');
    view
      .find(
        (node) =>
          node.type === 'button' &&
          node.props?.['aria-label']?.startsWith('Select identity Person'),
      )
      .props.onClick();
    await nextTick();
    assert.equal(selections[0].id, 'person');
    await settle();
    assert.equal(view.find((node) => node.type === 'dialog').el.open, false);
    assert.equal(focused, true);
    view
      .find((node) => node.type === 'button' && node.props?.id?.endsWith('-action'))
      .props.onClick();
    await settle();
    assert.equal(paths.at(-1), 'roles/options/identities?offset=0&identityType=contractor');
  } finally {
    view.app.unmount();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('shared dialog blocks dismissal while saving and restores focus after Escape', async () => {
  const previousDocument = globalThis.document;
  let focused = false;
  globalThis.document = {
    activeElement: {
      focus() {
        focused = true;
      },
    },
  };
  const state = reactive({
    open: true,
    busy: true,
    title: 'Edit provider',
    onClose: () => {
      state.open = false;
    },
  });
  const view = mount(AppDialog, undefined, state);
  try {
    await settle();
    const dialog = view.find((node) => node.type === 'dialog');
    assert.equal(dialog.el.open, true);
    dialog.props.onCancel({ preventDefault() {} });
    await settle();
    assert.equal(dialog.el.open, true);
    state.busy = false;
    await nextTick();
    dialog.props.onCancel({ preventDefault() {} });
    await settle();
    assert.equal(dialog.el.open, false);
    assert.equal(focused, true);
  } finally {
    view.app.unmount();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('platform object selection survives pagination', async () => {
  const paths = [];
  const state = reactive({
    resource: 'applications',
    modelValue: '',
    'onUpdate:modelValue': (value) => {
      state.modelValue = value;
    },
  });
  const view = mount(
    PlatformObjectSelector,
    async (path) => {
      paths.push(path);
      return {
        items: [{ id: path.includes('offset=50') ? 'second' : 'first', name: 'Application' }],
        total: 51,
      };
    },
    state,
  );
  try {
    await settle();
    view.find((node) => node.type === 'select').props.onChange({ target: { value: 'first' } });
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Next')
      .props.onClick();
    await settle();
    assert.equal(paths[1], 'internal-access/objects/applications?search=&offset=50');
    assert.equal(state.modelValue, 'first');
    assert.ok(view.find((node) => node.type === 'option' && node.props?.value === 'first'));
    assert.ok(view.find((node) => node.type === 'option' && node.props?.value === 'second'));
  } finally {
    view.app.unmount();
  }
});

test('provider validation reveals the connection tab before reporting missing fields', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { activeElement: { focus() {} } };
  let writes = 0;
  const view = mount(IdentityProviders, async (path, body) => {
    if (body) writes++;
    return { providers: [], callbackUrl: 'https://example.test/callback' };
  });
  try {
    await settle();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Add identity provider')
      .props.onClick();
    await settle();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'access')
      .props.onClick();
    await nextTick();
    const form = view.find((node) => node.type === 'form');
    let reported = false;
    form.el.checkValidity = () => false;
    form.el.querySelectorAll = () => [];
    form.el.reportValidity = () => {
      reported = true;
    };
    form.props.onSubmit({ preventDefault() {} });
    await settle();
    const connection = view.find(
      (node) => node.type === 'button' && node.children?.trim?.() === 'connection',
    );
    assert.equal(connection.props['aria-pressed'], true);
    assert.equal(reported, true);
    assert.equal(writes, 0);
  } finally {
    view.app.unmount();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('role tabs reveal invalid fields and retain authorizations selected across catalog pages', async () => {
  const previous = {
    Document: globalThis.Document,
    ShadowRoot: globalThis.ShadowRoot,
    window: globalThis.window,
    location: globalThis.location,
    document: globalThis.document,
  };
  globalThis.Document = class Document {};
  globalThis.ShadowRoot = class ShadowRoot {};
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.location = { hash: '#roles' };
  globalThis.document = { activeElement: { focus() {} } };
  const writes = [];
  const detail = {
    id: 'role',
    name: 'Finance',
    description: '',
    kind: 'business',
    status: 'active',
    assignmentRule: null,
    ownerIdentityId: null,
    ownerWorkgroupId: null,
    version: 1,
    createdAt: '2026-10-26',
    members: [],
    includedRoles: [],
    authorizations: [],
  };
  const view = mount(Roles, async (path, body) => {
    if (body) {
      writes.push(body);
      return detail;
    }
    if (path.startsWith('applications/entitlement-options'))
      return {
        items: [
          {
            id: path.includes('offset=50') ? 'second' : 'first',
            name: 'Read access',
            kind: 'group',
            application: { id: 'app', name: 'Application' },
          },
        ],
        total: 51,
        offset: path.includes('offset=50') ? 50 : 0,
      };
    if (path.startsWith('roles/directory?'))
      return {
        items: [
          {
            ...detail,
            id: path.includes('offset=50') ? 'nested-second' : 'nested-first',
            name: path.includes('offset=50') ? 'Second nested role' : 'First nested role',
            authorizationCount: 0,
            includedRoleCount: 0,
            matchingIdentityCount: 0,
          },
        ],
        total: 51,
        offset: path.includes('offset=50') ? 50 : 0,
      };
    if (path === 'roles/role?includeMembers=false') return { ...detail, matchingIdentityCount: 0 };
    if (path.startsWith('roles/role/members?'))
      return { items: [], total: 0, identityCount: 0, roleIdentityCount: 0, offset: 0 };
    return [];
  });
  try {
    await settle();
    view
      .find((node) => node.type === 'button' && node.children?.includes?.('Create role'))
      .props.onClick();
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'access')
      .props.onClick();
    await nextTick();
    const form = view.find((node) => node.type === 'form');
    form.el.checkValidity = () => false;
    form.el.querySelector = () => ({ closest: () => ({ dataset: { roleTab: 'general' } }) });
    let reported = false;
    form.el.reportValidity = () => {
      reported = true;
    };
    form.props.onSubmit({ preventDefault() {} });
    await settle();
    assert.equal(reported, true);
    assert.equal(
      view.find((node) => node.type === 'button' && node.children?.trim?.() === 'general').props[
        'aria-pressed'
      ],
      true,
    );
    assert.equal(writes.length, 0);
    view
      .find(
        (node) =>
          node.type === 'input' && node.props?.placeholder === 'For example, Finance analyst',
      )
      .props['onUpdate:modelValue']('Finance');
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'access')
      .props.onClick();
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Browse catalog')
      .props.onClick();
    await settle();
    view
      .find((node) => node.type === 'button' && node.props?.['aria-label'] === 'Select Read access')
      .props.onClick();
    await nextTick();
    nodes(
      view.find(
        (node) =>
          node.type === 'nav' && node.props?.['aria-label'] === 'Authorization catalog pages',
      ),
    )
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Next')
      .props.onClick();
    await settle();
    view
      .find((node) => node.type === 'button' && node.props?.['aria-label'] === 'Select Read access')
      .props.onClick();
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Done')
      .props.onClick();
    await settle();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Add roles')
      .props.onClick();
    await settle();
    view
      .find((node) => node.props?.['aria-label'] === 'Include role First nested role')
      .props.onClick();
    await nextTick();
    view
      .find(
        (node) =>
          node.type?.__name === 'DirectoryPager' && node.props.label === 'Included role pages',
      )
      .props.onPage(50);
    await settle();
    view
      .find((node) => node.props?.['aria-label'] === 'Include role Second nested role')
      .props.onClick();
    await nextTick();
    view
      .find(
        (node) =>
          node.type === 'select' &&
          nodes(node).some(
            (option) => option.type === 'option' && option.props?.value === 'filter',
          ),
      )
      .props['onUpdate:modelValue']('filter');
    await nextTick();
    const editor = view.find((node) => node.type?.__name === 'IdentityFilterEditor');
    editor.props['onUpdate:modelValue']({ kind: 'condition', field: 'email', op: 'notEmpty' });
    await nextTick();
    form.el.checkValidity = () => true;
    form.props.onSubmit({ preventDefault() {} });
    await settle();
    assert.deepEqual(writes[0].authorizationIds, ['first', 'second']);
    assert.deepEqual(writes[0].includedRoleIds, ['nested-first', 'nested-second']);
    assert.equal(writes[0].name, 'Finance');
    assert.deepEqual(writes[0].assignmentRule, {
      type: 'filter',
      filter: { kind: 'condition', field: 'email', op: 'notEmpty' },
    });
  } finally {
    view.app.unmount();
    for (const key of Object.keys(previous)) {
      if (previous[key] === undefined) delete globalThis[key];
      else globalThis[key] = previous[key];
    }
  }
});

test('catalog bulk selection clears on pagination and updates only the current page', async () => {
  const writes = [];
  const view = mount(
    RequestableCatalog,
    async (path, body) => {
      if (body) {
        writes.push(body);
        return {};
      }
      const second = path.includes('cursor=next-page');
      return {
        items: [
          {
            id: second ? 'second' : 'first',
            targetType: 'authorization',
            name: 'Read',
            application: 'Application',
            requestable: false,
          },
        ],
        nextCursor: second ? null : 'next-page',
      };
    },
    { workflows: [{ id: 'workflow', name: 'Owner approval', active: true }] },
  );
  try {
    await settle();
    view
      .find(
        (node) =>
          node.type === 'input' && node.props?.['aria-label'] === 'Select all items on this page',
      )
      .props.onChange();
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Next')
      .props.onClick();
    await settle();
    assert.equal(
      view.find(
        (node) =>
          node.type === 'input' && node.props?.['aria-label'] === 'Select all items on this page',
      ).props.checked,
      false,
    );
    const actionSelect = view.find(
      (node) =>
        node.type === 'select' &&
        nodes(node).some((child) => child.type === 'option' && child.props?.value === 'hide'),
    );
    actionSelect.props['onUpdate:modelValue']('workflow');
    view
      .find(
        (node) =>
          node.type === 'input' && node.props?.['aria-label'] === 'Select all items on this page',
      )
      .props.onChange();
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.includes?.('Apply to 1 selected'))
      .props.onClick();
    await settle();
    assert.deepEqual(writes[0], {
      action: 'grant',
      bindings: [{ targetType: 'authorization', targetId: 'second', workflowId: 'workflow' }],
    });
  } finally {
    view.app.unmount();
  }
});

test('approval comment remains associated with its approval when rejecting', async () => {
  const writes = [];
  const record = {
    id: 'request',
    requesterName: 'Requester',
    status: 'pending',
    createdAt: '2026-10-26T12:00:00Z',
    items: [
      {
        id: 'item',
        identityName: 'Recipient',
        targetName: 'Finance',
        status: 'pending',
        action: 'grant',
        approvals: [{ id: 'approval', approverName: 'Reviewer', status: 'pending' }],
      },
    ],
  };
  const view = mount(
    AccessRequests,
    async (path, body) => {
      if (body) {
        writes.push({ path, body });
        return {};
      }
      return {
        items: writes.length ? [] : [record],
        total: writes.length ? 0 : 1,
        pending: writes.length ? 0 : 1,
      };
    },
    { view: 'approvals', isAdmin: false },
  );
  try {
    await settle();
    const comment = view.find(
      (node) =>
        node.type === 'textarea' &&
        node.props?.['aria-label'] === 'Decision comment for Recipient, Finance',
    );
    assert.ok(comment);
    comment.props['onUpdate:modelValue']('No longer required');
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Reject…')
      .props.onClick();
    await settle();
    assert.equal(writes.length, 0, 'rejection requires confirmation');
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Reject & next')
      .props.onClick();
    await settle();
    assert.deepEqual(writes[0], {
      path: 'access-requests/approvals/approval/decision',
      body: { decision: 'reject', comment: 'No longer required' },
    });
    assert.ok(
      view.find((node) => node.props?.role === 'status' && node.children === 'Rejection recorded.'),
    );
  } finally {
    view.app.unmount();
  }
});

test('workflow step settings and undo survive returning to the flow and saving', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { getElementById: () => null, activeElement: null };
  const workflow = {
    id: 'workflow',
    name: 'Owner review',
    active: true,
    version: 2,
    steps: [
      { type: 'approval', mode: 'serial', approvers: [{ type: 'targetOwner' }] },
      { type: 'notification', recipients: [{ type: 'requester' }] },
    ],
  };
  const writes = [];
  const view = mount(
    WorkflowBuilder,
    async (path, body) => {
      writes.push({ path, body });
      return { ...workflow, ...body, version: 3 };
    },
    { workflows: [workflow] },
  );
  try {
    view
      .find((node) => node.type === 'button' && node.props?.['aria-label'] === 'Edit Owner review')
      .props.onClick();
    await settle();
    view
      .find(
        (node) =>
          node.type === 'button' && node.props?.['aria-label'] === 'Configure step 1: approval',
      )
      .props.onClick();
    await settle();
    view
      .find(
        (node) =>
          node.type === 'select' &&
          nodes(node).some(
            (option) => option.type === 'option' && option.props?.value === 'parallel',
          ),
      )
      .props['onUpdate:modelValue']('parallel');
    await nextTick();
    view
      .find(
        (node) =>
          node.type === 'select' &&
          nodes(node).some((option) => option.type === 'option' && option.props?.value === 'first'),
      )
      .props['onUpdate:modelValue']('first');
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Done · Back to flow')
      .props.onClick();
    await settle();
    view
      .find(
        (node) =>
          node.type === 'button' && node.props?.['aria-label'] === 'Configure step 2: notification',
      )
      .props.onClick();
    await settle();
    view
      .find((node) => node.type === 'button' && node.props?.['aria-label'] === 'Remove step 2')
      .props.onClick();
    await settle();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Undo')
      .props.onClick();
    await nextTick();
    view.find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    await settle();
    assert.equal(writes[0].path, 'access-request-admin/workflows/workflow');
    assert.equal(writes[0].body.version, 2);
    assert.deepEqual(writes[0].body.steps, [
      {
        type: 'approval',
        mode: 'parallel',
        parallelPolicy: 'first',
        approvers: [{ type: 'targetOwner' }],
      },
      { type: 'notification', recipients: [{ type: 'requester' }], title: '', message: '' },
    ]);
  } finally {
    view.app.unmount();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('attribute preview uses the shared picker scoped to the selected identity type', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { activeElement: null };
  const writes = [];
  const definition = {
    id: 'department',
    key: 'department',
    displayName: 'Department',
    dataType: 'string',
    required: false,
    multiValued: false,
    hidden: false,
    section: null,
    version: 1,
  };
  const view = mount(IdentityConfiguration, async (path, body) => {
    if (path.startsWith('applications?')) return { items: [], total: 0, offset: 0, limit: 25 };
    if (path === 'applications/app') return { id: 'app', name: 'Application' };
    if (body) {
      writes.push({ path, body });
      return { value: 'Finance', applicationId: 'app' };
    }
    if (path === 'identity-configuration/types')
      return ['human', 'contractor'].map((key) => ({
        key,
        displayName: key,
        statuses: ['active'],
        version: 1,
      }));
    if (path.endsWith('/attribute-flows'))
      return {
        sources: [
          {
            attribute: 'department',
            applicationId: 'hr',
            applicationName: 'People HR',
            path: 'department',
          },
        ],
        targets: [
          {
            attributes: ['department'],
            operation: 'Attribute sync',
            applicationId: 'workspace',
            applicationName: 'Workspace',
            accountType: 'user',
            path: 'division',
            enabled: true,
          },
          {
            attributes: ['jobTitle'],
            operation: 'Attribute sync',
            applicationId: 'engineering',
            applicationName: 'Engineering',
            accountType: 'user',
            path: 'title',
            enabled: true,
          },
        ],
      };
    if (path.endsWith('/attributes')) return [definition];
    if (path.endsWith('/refresh-plan')) return { rules: [], version: 1 };
    if (path.endsWith('/sources'))
      return {
        sources: [{ applicationId: 'app', sourcePath: ['department'], transforms: [] }],
        revision: '1',
      };
    if (path.startsWith('roles/options/identities/'))
      return { id: 'person', displayName: 'Person' };
    return [];
  });
  try {
    await settle();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'contractor')
      .props.onClick();
    await settle();
    view
      .find(
        (node) =>
          node.type === 'button' &&
          nodes(node).some((child) => child.type === 'strong' && child.children === 'Department'),
      )
      .props.onClick();
    await settle();
    view
      .find(
        (node) =>
          node.type === 'button' &&
          nodes(node).some((child) => child.children?.trim?.() === 'Targets'),
      )
      .props.onClick();
    await settle();
    const sync = view.find((node) => node.type?.__name === 'AttributeSyncTargets');
    assert.equal(sync.props.targets.length, 1);
    assert.equal(sync.props.targets[0].applicationName, 'Workspace');
    view
      .find(
        (node) =>
          node.type === 'button' &&
          nodes(node).some((child) => child.children?.trim?.() === '1 · Read from applications'),
      )
      .props.onClick();
    await settle();
    view
      .find(
        (node) => node.type === 'button' && node.children?.trim?.() === 'Preview identity value',
      )
      .props.onClick();
    await nextTick();
    const picker = view.find((node) => node.type?.__name === 'IdentitySelector');
    assert.equal(picker.component.props.identityType, 'contractor');
    picker.props['onUpdate:modelValue']('person');
    picker.props.onSelect({ id: 'person', displayName: 'Person', kind: 'identity' });
    await settle();
    assert.deepEqual(writes[0], {
      path: 'identity-configuration/types/contractor/attributes/department/preview',
      body: { identityId: 'person' },
    });
  } finally {
    view.app.unmount();
    globalThis.document = previousDocument;
  }
});

test('application validation reveals the first invalid section before reporting field validity', async () => {
  const previous = { window: globalThis.window, location: globalThis.location };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.location = { hash: '#applications/new' };
  let writes = 0;
  const view = mount(Applications, async (path, body) => {
    if (path.startsWith('applications?')) return { items: [], total: 0 };
    if (body) writes++;
    return path === 'identity-configuration/types'
      ? [{ key: 'human', displayName: 'Human', statuses: ['active'] }]
      : [];
  });
  try {
    await settle();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'correlation')
      .props.onClick();
    await nextTick();
    const form = view.find((node) => node.type === 'form');
    let opened = false;
    const invalidField = {
      closest: (selector) =>
        selector === 'details'
          ? {
              setAttribute: () => {
                opened = true;
              },
            }
          : { dataset: { section: 'connection' } },
    };
    form.el.querySelector = () => invalidField;
    form.el.checkValidity = () => {
      form.props.onInvalidCapture({ target: invalidField });
      return false;
    };
    let reported = false;
    form.el.reportValidity = () => {
      reported = true;
    };
    form.props.onSubmit({ preventDefault() {} });
    await settle();
    assert.equal(opened, true);
    assert.equal(reported, true);
    assert.equal(
      view.find((node) => node.type === 'button' && node.children?.trim?.() === 'connection').props[
        'aria-pressed'
      ],
      true,
    );
    assert.equal(writes, 0);
  } finally {
    view.app.unmount();
    for (const key of Object.keys(previous)) {
      if (previous[key] === undefined) delete globalThis[key];
      else globalThis[key] = previous[key];
    }
  }
});

test('identity directory offers configured lifecycle statuses and applies them to server filters', async () => {
  const previous = { window: globalThis.window, location: globalThis.location };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.location = { hash: '#identities' };
  const paths = [];
  const view = mount(Identities, async (path) => {
    paths.push(path);
    if (path === 'reporting/catalog')
      return {
        identities: {
          fields: [
            { key: 'displayName', label: 'Name', type: 'string', operators: ['eq', 'contains'] },
          ],
          relations: {},
        },
      };
    if (path === 'identities/options')
      return {
        types: [{ key: 'human', displayName: 'Human', statuses: ['active', 'on_leave'] }],
        applications: [],
        sources: [],
      };
    return { items: [], total: 0 };
  });
  try {
    await settle();
    const status = view.find(
      (node) =>
        node.type === 'select' &&
        nodes(node).some(
          (option) => option.type === 'option' && option.props?.value === 'on_leave',
        ),
    );
    assert.ok(status);
    status.props['onUpdate:modelValue']('on_leave');
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === '+ Condition')
      .props.onClick();
    await nextTick();
    view
      .find((node) => node.type === 'input' && node.props?.['aria-label'] === 'Filter value')
      .props.onInput({ target: { value: 'Alice' } });

    await nextTick();
    view.find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    await settle();
    assert.ok(
      paths.some(
        (path) =>
          path.startsWith('identities?') &&
          new URLSearchParams(path.split('?')[1]).get('status') === 'on_leave',
      ),
    );
    const submitted = paths.filter((path) => path.startsWith('identities?')).at(-1);
    assert.deepEqual(JSON.parse(new URLSearchParams(submitted.split('?')[1]).get('filter')), {
      kind: 'all',
      children: [{ kind: 'condition', field: 'displayName', op: 'eq', value: 'Alice' }],
    });
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Reset filters')
      .props.onClick();
    await settle();
    const resetParams = new URLSearchParams(
      paths
        .filter((path) => path.startsWith('identities?'))
        .at(-1)
        .split('?')[1],
    );
    assert.equal(resetParams.has('status'), false);
    assert.deepEqual(JSON.parse(resetParams.get('filter')), { kind: 'all', children: [] });
  } finally {
    view.app.unmount();
    for (const key of Object.keys(previous)) {
      if (previous[key] === undefined) delete globalThis[key];
      else globalThis[key] = previous[key];
    }
  }
});

test('report filter controls preserve boolean and numeric values', async () => {
  const state = reactive({
    modelValue: { kind: 'condition', field: 'enabled', op: 'eq', value: true },
    dataset: 'identities',
    catalog: {
      identities: {
        fields: [
          { key: 'enabled', label: 'Enabled', type: 'boolean', operators: ['eq', 'ne'] },
          { key: 'count', label: 'Count', type: 'number', operators: ['eq', 'gt'] },
        ],
        relations: {},
      },
    },
    'onUpdate:modelValue': (value) => {
      state.modelValue = value;
    },
  });
  const view = mount(ReportFilter, undefined, state);
  try {
    view
      .find((node) => node.type === 'select' && node.props?.['aria-label'] === 'Value')
      .props.onChange({ target: { value: 'false' } });
    await nextTick();
    assert.equal(state.modelValue.value, false);
    view
      .find((node) => node.type === 'select' && node.props?.['aria-label'] === 'Field')
      .props.onChange({ target: { value: 'count' } });
    await nextTick();
    view
      .find((node) => node.type === 'input' && node.props?.['aria-label'] === 'Filter value')
      .props.onInput({ target: { value: '4.5' } });
    await nextTick();
    assert.equal(state.modelValue.value, 4.5);
  } finally {
    view.app.unmount();
  }
});

test('duty policy dialog keeps selections in the correct conflict groups', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { activeElement: { focus() {} }, getElementById: () => ({ focus() {} }) };
  const writes = [];
  const view = mount(Duties, async (path, body) => {
    if (body) {
      writes.push(body);
      return {};
    }
    if (path.startsWith('access-request-admin/bindings'))
      return {
        items: [
          { id: 'a', targetType: 'authorization', name: 'Create suppliers' },
          { id: 'b', targetType: 'authorization', name: 'Approve payments' },
        ],
        nextCursor: null,
      };
    return { items: [], hasMore: false };
  });
  const addButton = (group) => {
    const section = view.find(
      (node) =>
        node.type === 'section' &&
        Array.isArray(node.children) &&
        node.children.some((child) => child.type === 'h3' && child.children === group),
    );
    return nodes(section).find(
      (node) => node.type === 'button' && node.children?.trim?.() === 'Add roles or entitlements',
    );
  };
  const choose = (name) => {
    const row = view.find(
      (node) =>
        node.type === 'div' &&
        Array.isArray(node.children) &&
        node.children.some(
          (child) => child.type === 'button' || child.type?.__name === 'AppButton',
        ) &&
        nodes(node).some((child) => child.type === 'strong' && child.children === name),
    );
    nodes(row)
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Add')
      .props.onClick();
  };
  try {
    await settle();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Create policy')
      .props.onClick();
    await settle();
    view
      .find(
        (node) =>
          node.type === 'input' &&
          node.props?.placeholder === 'For example: Supplier creation and payment approval',
      )
      .props['onUpdate:modelValue']('Supplier separation');
    await nextTick();
    addButton('Group A').props.onClick();
    await settle();
    choose('Create suppliers');
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Done')
      .props.onClick();
    await settle();
    addButton('Group B').props.onClick();
    await settle();
    choose('Approve payments');
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Done')
      .props.onClick();
    await settle();
    view
      .find((node) => node.type === 'form' && !node.props?.class)
      .props.onSubmit({ preventDefault() {} });
    await settle();
    assert.deepEqual(writes[0].left, [{ targetType: 'authorization', targetId: 'a' }]);
    assert.deepEqual(writes[0].right, [{ targetType: 'authorization', targetId: 'b' }]);
    assert.equal(
      view.find((node) => node.type === 'dialog'),
      undefined,
    );
  } finally {
    view.app.unmount();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('transform workspace preserves joined attribute order and pipeline order while editing', async () => {
  const state = reactive({
    modelValue: [
      { op: 'joinFields', value: ' ', fields: ['firstName', 'lastName'] },
      { op: 'lowercase' },
    ],
    automaticInputs: true,
    inputOptions: [
      { label: 'First name', path: ['attributes', 'firstName'] },
      { label: 'Last name', path: ['attributes', 'lastName'] },
    ],
    'onUpdate:modelValue': (value) => {
      state.modelValue = value;
    },
  });
  const view = mount(TransformPipeline, undefined, state);
  try {
    view
      .find(
        (node) => node.type === 'button' && node.children?.includes?.('Configure transformations'),
      )
      .props.onClick();
    await nextTick();
    assert.equal(view.find((node) => node.type === 'dialog').el.open, true);
    const buttons = () =>
      nodes(view.app._instance.subTree).filter(
        (node) => node.type === 'button' && node.children?.trim?.() === 'Move down',
      );
    buttons()[0].props.onClick();
    await nextTick();
    assert.deepEqual(state.modelValue[0].fields, ['lastName', 'firstName']);
    buttons().at(-1).props.onClick();
    await nextTick();
    assert.deepEqual(
      state.modelValue.map((step) => step.op),
      ['lowercase', 'joinFields'],
    );
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Remove step')
      .props.onClick();
    await nextTick();
    assert.deepEqual(
      state.modelValue.map((step) => step.op),
      ['lowercase'],
    );
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Done')
      .props.onClick();
    assert.equal(view.find((node) => node.type === 'dialog').el.open, false);
  } finally {
    view.app.unmount();
  }
});

test('request recipient picker retains selections across server pages and enforces its selection limit', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { activeElement: { focus() {} } };
  const paths = [];
  const state = reactive({
    modelValue: [],
    max: 2,
    optionsPath: 'access-requests/eligible-identities',
    detailPath: 'access-requests/eligible-identities',
    'onUpdate:modelValue': (value) => {
      state.modelValue = value;
    },
  });
  const view = mount(
    IdentityListSelector,
    async (path) => {
      paths.push(path);
      const second = path.includes('offset=50');
      return {
        items: [{ id: second ? 'b' : 'a', displayName: second ? 'Beta' : 'Alpha' }],
        total: 51,
        offset: second ? 50 : 0,
      };
    },
    state,
  );
  const open = () =>
    view
      .find((node) => node.type === 'button' && node.props?.id?.endsWith('-action'))
      .props.onClick();
  const pick = (name) =>
    view
      .find(
        (node) =>
          node.type === 'button' &&
          node.props?.['aria-label']?.startsWith(`Select identity ${name}`),
      )
      .props.onClick();
  try {
    open();
    await settle();
    pick('Alpha');
    await nextTick();
    open();
    await settle();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Next')
      .props.onClick();
    await settle();
    pick('Beta');
    await nextTick();
    assert.deepEqual(
      state.modelValue.map((person) => person.id),
      ['a', 'b'],
    );
    assert.ok(paths.includes('access-requests/eligible-identities?offset=50'));
    assert.equal(
      paths.some((path) => path.startsWith('roles/')),
      false,
    );
    assert.equal(
      view.find((node) => node.type?.__name === 'IdentitySelector').component.props.disabled,
      true,
    );
    view
      .find((node) => node.type === 'button' && node.props?.['aria-label'] === 'Remove Alpha')
      .props.onClick();
    await nextTick();
    assert.deepEqual(
      state.modelValue.map((person) => person.id),
      ['b'],
    );
  } finally {
    view.app.unmount();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('role membership preserves separate grants while searching and paging on the server', async () => {
  const paths = [];
  const identity = { id: 'identity', displayName: 'Alex Morgan', email: 'alex@example.test' };
  const assignments = [
    {
      id: 'rule-grant',
      identity,
      source: 'assignment-rule',
      reason: 'Matches Finance',
      validFrom: '2026-01-01T00:00:00Z',
      validUntil: null,
    },
    {
      id: 'request-grant',
      identity,
      source: 'access-request',
      reason: 'Approved until year end',
      validFrom: '2026-01-02T00:00:00Z',
      validUntil: '2026-12-31T00:00:00Z',
    },
  ];
  const view = mount(
    RoleMembers,
    async (path) => {
      paths.push(path);
      return {
        items: assignments,
        total: 100001,
        identityCount: 100000,
        roleIdentityCount: 100000,
        offset: path.includes('offset=50') ? 50 : 0,
      };
    },
    { roleId: 'role', automatic: true },
  );
  try {
    await settle();
    assert.equal(paths[0], 'roles/role/members?search=&offset=0');
    assert.ok(view.find((node) => node.type === 'td' && node.children === 'Matches Finance'));
    assert.ok(
      view.find((node) => node.type === 'td' && node.children === 'Approved until year end'),
    );
    const pager = () => view.find((node) => node.type?.__name === 'DirectoryPager');
    assert.equal(pager().props.total, 100001);
    pager().props.onPage(50);
    await settle();
    assert.ok(paths.at(-1).endsWith('offset=50'));
    view.find((node) => node.type === 'input').props['onUpdate:modelValue']('Alex');
    await nextTick();
    view.find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    await settle();
    assert.equal(paths.at(-1), 'roles/role/members?search=Alex&offset=0');
    pager().props.onPage(50);
    await settle();
    assert.equal(paths.at(-1), 'roles/role/members?search=Alex&offset=50');
  } finally {
    view.app.unmount();
  }
});

test('requestable access selection survives server pages and filters, and enforces the 20-item limit', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { activeElement: { focus() {} } };
  const paths = [];
  const target = (id) => ({
    targetType: 'role',
    targetId: id,
    name: id,
    application: null,
    description: 'Business access',
    workflowId: 'workflow',
  });
  const state = reactive({
    modelValue: [],
    request: async (path) => {
      paths.push(path);
      return {
        items: [target(path.includes('offset=50') ? 'Second access' : 'First access')],
        total: 1000000,
        offset: path.includes('offset=50') ? 50 : 0,
      };
    },
    'onUpdate:modelValue': (value) => (state.modelValue = value),
  });
  const view = mount(AccessTargetSelector, null, state);
  try {
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Browse access')
      .props.onClick();
    await settle();
    view.find((node) => node.type === 'input' && node.props.type === 'checkbox').props.onChange();
    await nextTick();
    view.find((node) => node.type?.__name === 'DirectoryPager').props.onPage(50);
    await settle();
    view.find((node) => node.type === 'input' && node.props.type === 'checkbox').props.onChange();
    await nextTick();
    assert.deepEqual(
      state.modelValue.map((item) => item.targetId),
      ['First access', 'Second access'],
    );
    view
      .find((node) => node.type === 'input' && node.props.id === 'request-access-search')
      .props['onUpdate:modelValue']('Reports');
    await nextTick();
    view.find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    await settle();
    assert.ok(paths.at(-1).includes('search=Reports'));
    assert.ok(paths.at(-1).endsWith('offset=0'));
    assert.equal(state.modelValue.length, 2);
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Done')
      .props.onClick();
    await nextTick();
    assert.ok(view.find((node) => node.props?.['aria-label'] === 'Remove access First access'));
    view
      .find((node) => node.props?.['aria-label'] === 'Remove access First access')
      .props.onClick();
    await nextTick();
    assert.deepEqual(
      state.modelValue.map((item) => item.targetId),
      ['Second access'],
    );
    state.modelValue = Array.from({ length: 20 }, (_, index) => target(`selected-${index}`));
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Browse access')
      .props.onClick();
    await settle();
    const checkbox = view.find((node) => node.type === 'input' && node.props.type === 'checkbox');
    assert.equal(checkbox.props.disabled, true);
    checkbox.props.onChange();
    await nextTick();
    assert.equal(state.modelValue.length, 20);
  } finally {
    view.app.unmount();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('request submission uses all selected catalog objects and clears the draft only after success', async () => {
  const writes = [];
  const view = mount(
    AccessRequests,
    async (path, body) => {
      if (body) {
        writes.push({ path, body });
        if (writes.length === 1) throw Error('Approval service unavailable');
        return { id: 'request-id' };
      }
      if (path === 'access-requests/catalog?includeItems=false')
        return {
          items: [],
          total: 1000000,
          allowSelf: true,
          requester: { id: 'self', displayName: 'Alex Morgan' },
        };
      return [];
    },
    { isAdmin: false, view: 'requests' },
  );
  try {
    await settle();
    const picker = () => view.find((node) => node.type?.__name === 'AccessTargetSelector');
    picker().props['onUpdate:modelValue']([
      {
        targetType: 'role',
        targetId: 'role',
        name: 'Finance role',
        application: null,
        description: null,
        workflowId: 'workflow',
      },
      {
        targetType: 'authorization',
        targetId: 'authorization',
        name: 'Reporting access',
        application: 'Finance',
        description: null,
        workflowId: 'workflow',
      },
    ]);
    await nextTick();
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Submit request')
      .props.onClick();
    await settle();
    assert.equal(picker().props.modelValue.length, 2);
    view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Submit request')
      .props.onClick();
    await settle();
    assert.equal(writes.length, 2);
    assert.equal(writes[0].path, 'access-requests');
    assert.deepEqual(writes[0].body.identityIds, ['self']);
    assert.deepEqual(writes[0].body.targets, [
      { targetType: 'role', targetId: 'role' },
      { targetType: 'authorization', targetId: 'authorization' },
    ]);
    assert.deepEqual(picker().props.modelValue, []);
  } finally {
    view.app.unmount();
  }
});

test('Tasks exposes platform and remote aggregation without a schedule, CSV upload, and failed-run retry', async () => {
  const writes = [];
  const result = {
    schedules: [],
    identityTypes: [],
    aggregations: [],
    refreshes: [],
    dutyScans: [],
    applications: [
      ...['platform', 'scim', 'webservices', 'entra', 'csv'].map((connectorType, i) => ({
        id: `app-${i}`,
        name: `Test ${connectorType}`,
        connectorType,
        status: 'active',
        canAggregate: true,
      })),
      {
        id: 'unconfigured',
        name: 'Not configured',
        connectorType: null,
        status: 'active',
        canAggregate: false,
      },
    ],
    aggregationTasks: [
      {
        id: 'failed-task',
        application_id: 'app-0',
        status: 'failed',
        attempts: 3,
        error: 'Test failure',
        created_at: '2026-10-26T00:00:00Z',
        next_attempt_at: '2026-10-26T00:01:00Z',
      },
    ],
  };
  const view = mount(Tasks, async (path, body) => {
    if (body) {
      writes.push({ path, body });
      return { id: 'queued-task', status: 'queued' };
    }
    return result;
  });
  const row = (label) =>
    view.find(
      (node) =>
        node.type === 'div' &&
        String(node.props?.class).includes('flex-lg-row') &&
        nodes(node).some((child) => child.type === 'strong' && child.children === label),
    );
  const button = (tree, name) =>
    nodes(tree).find((node) => node.type === 'button' && node.children?.trim?.() === name);
  try {
    await settle();
    for (const type of ['platform', 'scim', 'webservices', 'entra'])
      assert.ok(row(`Aggregate Test ${type}`));
    assert.equal(row('Aggregate Not configured'), undefined);
    const platform = row('Aggregate Test platform');
    assert.equal(button(platform, 'Run now').props.disabled, false);
    await button(platform, 'Run now').props.onClick();
    await settle();
    assert.equal(writes[0].path, 'tasks/aggregations/app-0/run');
    await button(row('Import Test csv'), 'Upload CSV').props.onClick();
    await nextTick();
    const upload = view.find(
      (node) =>
        node.type === 'section' && node.props?.['aria-label'] === 'Upload CSV for aggregation',
    );
    assert.ok(upload);
    nodes(upload)
      .find((node) => node.type === 'input')
      .props.onChange({
        target: { files: [{ size: 24, text: async () => 'id,name\n1,Example' }] },
      });
    await nextTick();
    await button(
      view.find(
        (node) =>
          node.type === 'section' && node.props?.['aria-label'] === 'Upload CSV for aggregation',
      ),
      'Queue import',
    ).props.onClick();
    await settle();
    assert.equal(writes[1].path, 'tasks/aggregations/app-4/run');
    assert.equal(writes[1].body.csv, 'id,name\n1,Example');
    await view
      .find((node) => node.type === 'button' && node.children?.trim?.() === 'Retry aggregation')
      .props.onClick();
    await settle();
    assert.equal(writes[2].path, 'tasks/aggregations/failed-task/retry');
  } finally {
    view.app.unmount();
  }
});

test('shared identity conditions preview uses bounded server results and discards stale matches after edits', async () => {
  const calls = [];
  let resolvePreview;
  const state = reactive({
    modelValue: { kind: 'all', children: [] },
    preview: true,
    'onUpdate:modelValue': (value) => {
      state.modelValue = value;
    },
  });
  const view = mount(
    IdentityFilterEditor,
    async (path) => {
      calls.push(path);
      if (path === 'reporting/catalog')
        return {
          identities: {
            fields: [{ key: 'status', label: 'Status', type: 'string', operators: ['eq'] }],
            relations: {},
          },
        };
      return new Promise((resolve) => {
        resolvePreview = resolve;
      });
    },
    state,
  );
  try {
    await settle();
    const preview = () =>
      view.find(
        (node) => node.type === 'button' && node.children === 'Preview matching identities',
      );
    preview().props.onClick();
    await settle();
    const params = new URLSearchParams(calls.at(-1).split('?')[1]);
    assert.equal(params.get('limit'), '5');
    assert.equal(params.get('status'), 'active');
    assert.deepEqual(JSON.parse(params.get('filter')), state.modelValue);
    state.modelValue = { kind: 'condition', field: 'status', op: 'eq', value: 'inactive' };
    await settle();
    resolvePreview({ items: [{ id: 'one', displayName: 'Old preview' }], total: 42 });
    await settle();
    assert.ok(
      !view.find((node) => node.type === 'strong' && node.children === '42 matching identities'),
    );
    preview().props.onClick();
    await settle();
    resolvePreview({ items: [], total: 0 });
    await settle();
    assert.ok(
      view.find((node) => node.type === 'strong' && node.children === '0 matching identities'),
    );
    const clear = view.find(
      (node) => node.type === 'button' && node.children?.trim?.() === 'Clear conditions',
    );
    assert.equal(clear.props.type, 'button');
    clear.props.onClick();
    await settle();
    assert.deepEqual(state.modelValue, { kind: 'all', children: [] });
  } finally {
    view.app.unmount();
  }
});

test('role editor saves canonical JavaScript rules', async () => {
  const previous = {
    window: globalThis.window,
    location: globalThis.location,
    document: globalThis.document,
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.location = { hash: '#roles/role' };
  globalThis.document = { activeElement: { focus() {} } };
  const writes = [];
  const role = {
    id: 'role',
    name: 'Finance',
    kind: 'business',
    status: 'active',
    version: 1,
    assignmentRule: {
      type: 'javascript',
      code: 'return identity.attributes.department === \"Finance\";',
    },
    authorizations: [],
    includedRoles: [],
    matchingIdentityCount: 1,
  };
  const view = mount(Roles, async (path, body) => {
    if (body) {
      writes.push(body);
      return { ...role, assignmentRule: body.assignmentRule };
    }
    if (path === 'roles/role?includeMembers=false') return role;
    if (path.includes('/members?'))
      return { items: [], total: 0, identityCount: 0, roleIdentityCount: 0, offset: 0 };
    return { items: [], total: 0, offset: 0 };
  });
  try {
    await settle();
    const method = view.find(
      (node) =>
        node.type === 'select' &&
        nodes(node).some(
          (option) => option.type === 'option' && option.props?.value === 'javascript',
        ),
    );
    assert.ok(method);
    assert.ok(
      !nodes(method).some((node) => node.type === 'option' && node.props?.value === 'attribute'),
    );
    assert.equal(method.props['onUpdate:modelValue'] !== undefined, true);
    assert.ok(
      !view.find((node) => node.type === 'input' && node.props?.list === 'role-attribute-values'),
    );
    const code = view.find(
      (node) => node.type === 'textarea' && node.props?.spellcheck === 'false',
    );
    assert.ok(code.el.value.includes('identity.attributes.department'));
    const form = view.find((node) => node.type === 'form');
    form.el.checkValidity = () => true;
    form.props.onSubmit({ preventDefault() {} });
    await settle();
    assert.equal(writes[0].assignmentRule.type, 'javascript');
    assert.equal(writes[0].assignmentRule.code, code.el.value);
  } finally {
    view.app.unmount();
    for (const key of Object.keys(previous)) {
      if (previous[key] === undefined) delete globalThis[key];
      else globalThis[key] = previous[key];
    }
  }
});

test('filter value suggestions include known values, search the server lazily and ignore stale fields', async () => {
  const pending = [];
  const state = reactive({
    modelValue: '',
    dataset: 'identities',
    operator: 'eq',
    field: {
      key: 'status',
      label: 'Status',
      type: 'string',
      operators: ['eq'],
      examples: ['active', 'on_leave'],
    },
    'onUpdate:modelValue': (value) => {
      state.modelValue = value;
    },
  });
  const view = mount(
    FilterValue,
    (path) => new Promise((resolve, reject) => pending.push({ path, resolve, reject })),
    state,
  );
  const input = () => view.find((node) => node.type === 'input');
  const option = (value) =>
    view.find((node) => node.type === 'option' && node.props?.value === value);
  try {
    assert.ok(option('on_leave'));
    assert.equal(pending.length, 0);
    input().props.onFocus();
    await new Promise((resolve) => setTimeout(resolve, 270));
    assert.equal(new URLSearchParams(pending[0].path.split('?')[1]).get('field'), 'status');
    state.field = { key: 'displayName', label: 'Name', type: 'string', operators: ['eq'] };
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 270));
    pending[0].resolve({ items: ['stale_status'], more: false });
    pending[1].resolve({ items: ['Alex'], more: true });
    await settle();
    assert.ok(!option('stale_status'));
    assert.ok(option('Alex'));
    assert.ok(
      view.find((node) => node.type === 'small' && node.children.includes('Type to narrow')),
    );
    input().props.onInput({ target: { value: 'Any custom value' } });
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 270));
    pending[2].reject(new Error('Offline'));
    await settle();
    assert.equal(state.modelValue, 'Any custom value');
    assert.ok(
      view.find(
        (node) => node.type === 'small' && node.children.includes('Suggestions unavailable'),
      ),
    );
  } finally {
    view.app.unmount();
  }
});

test('multiple filter values preserve numeric zero, false, and strings containing commas', async () => {
  const state = reactive({
    modelValue: [],
    dataset: 'identities',
    operator: 'in',
    field: { key: 'cost', label: 'Cost', type: 'number', operators: ['in'], examples: [0, 4.5] },
    'onUpdate:modelValue': (value) => {
      state.modelValue = value;
    },
  });
  const view = mount(FilterValue, undefined, state);
  async function choose(value) {
    const input = view.find((node) => node.type === 'input');
    input.props.onInput({ target: { value } });
    await nextTick();
    input.props.onChange();
    await nextTick();
  }
  try {
    await choose('0');
    await choose('4.5');
    assert.deepEqual(state.modelValue, [0, 4.5]);
    state.modelValue = [];
    state.field = { key: 'enabled', label: 'Enabled', type: 'boolean', operators: ['in'] };
    await nextTick();
    assert.ok(view.find((node) => node.type === 'option' && node.props?.value === 'false'));
    await choose('false');
    assert.deepEqual(state.modelValue, [false]);
    state.modelValue = [];
    state.field = {
      key: 'office',
      label: 'Office',
      type: 'string',
      operators: ['in'],
      examples: ['Paris, France'],
    };
    await nextTick();
    await choose('Paris, France');
    assert.deepEqual(state.modelValue, ['Paris, France']);
    view
      .find(
        (node) =>
          node.type === 'button' && node.props?.['aria-label'] === 'Remove value Paris, France',
      )
      .props.onClick();
    await nextTick();
    assert.deepEqual(state.modelValue, []);
  } finally {
    view.app.unmount();
  }
});

test('advanced request recipient rules use shared filters and preserve existing manager and attribute settings', async () => {
  const writes = [];
  let catalogLoads = 0;
  const existing = [
    { type: 'manager', depth: 'direct' },
    { type: 'attribute', key: 'department' },
  ];
  const view = mount(
    AccessRequests,
    async (path, body) => {
      if (path === 'access-request-admin/policy') {
        if (body) {
          writes.push(JSON.parse(JSON.stringify(body)));
          return body;
        }
        return { allowSelf: true, delegation: JSON.parse(JSON.stringify(existing)) };
      }
      if (path === 'reporting/catalog') {
        catalogLoads++;
        return {
          identities: {
            fields: [
              { key: 'displayName', label: 'Name', type: 'string', operators: ['eq'] },
              {
                key: 'status',
                label: 'Status',
                type: 'string',
                operators: ['eq'],
                examples: ['active', 'on_leave'],
              },
            ],
            relations: {},
          },
        };
      }
      return [];
    },
    { isAdmin: true, view: 'admin' },
  );
  const button = (label) =>
    view.find((node) => node.type === 'button' && node.children?.trim?.() === label);
  try {
    await settle();
    button('Add identity rule').props.onClick();
    await settle();
    assert.ok(!button('Save request permissions'));
    const editorPanel = view.find(
      (node) => node.type === 'section' && node.props?.['aria-label'] === 'Identity rule editor',
    );
    assert.equal(nodes(editorPanel).filter((node) => node.type === 'h4').length, 2);
    assert.ok(!nodes(editorPanel).some((node) => node.type === 'details'));
    assert.equal(button('Add rule').props.disabled, true);
    const requesterRadios = nodes(editorPanel).filter(
      (node) => node.type === 'input' && node.props?.name?.endsWith('-requester'),
    );
    requesterRadios[1].props.onChange();
    await settle();
    const editors = nodes(view.app._instance.subTree).filter(
      (node) => node.type?.__name === 'IdentityFilterEditor',
    );
    assert.equal(editors.length, 2);
    const requesterFilter = {
      kind: 'condition',
      field: 'displayName',
      op: 'eq',
      value: 'Helpdesk',
    };
    const recipientFilter = { kind: 'condition', field: 'status', op: 'eq', value: 'on_leave' };
    editors[0].props['onUpdate:modelValue'](requesterFilter);
    editors[1].props['onUpdate:modelValue'](recipientFilter);
    await settle();
    assert.equal(catalogLoads, 1);
    await button('Add rule').props.onClick();
    await settle();
    const summaryCard = view.find(
      (node) => node.type === 'article' && node.props?.['aria-label'] === 'Identity rule 1',
    );
    assert.ok(summaryCard);
    assert.ok(!nodes(summaryCard).some((node) => node.type === 'details'));
    assert.ok(
      nodes(summaryCard).some((node) => node.type === 'p' && node.children === 'Name is Helpdesk'),
    );
    assert.ok(
      nodes(summaryCard).some(
        (node) => node.type === 'p' && node.children === 'Status is on_leave',
      ),
    );
    await button('Save request permissions').props.onClick();
    await settle();
    assert.deepEqual(writes[0], {
      allowSelf: true,
      delegation: [...existing, { type: 'filter', requesterFilter, recipientFilter }],
    });
    assert.equal(button('Save request permissions').props.disabled, true);
    view
      .find(
        (node) => node.type === 'button' && node.props?.['aria-label'] === 'Edit identity rule 1',
      )
      .props.onClick();
    await settle();
    const editingFilters = nodes(view.app._instance.subTree).filter(
      (node) => node.type?.__name === 'IdentityFilterEditor',
    );
    editingFilters[0].props['onUpdate:modelValue']({
      ...requesterFilter,
      value: 'Unsaved requester',
    });
    await settle();
    button('Cancel').props.onClick();
    await settle();
    assert.equal(button('Save request permissions').props.disabled, true);
    assert.ok(view.find((node) => node.type === 'p' && node.children === 'Name is Helpdesk'));
    button('Add identity rule').props.onClick();
    await settle();
    button('Cancel').props.onClick();
    await settle();
    assert.ok(
      !view.find(
        (node) => node.type === 'article' && node.props?.['aria-label'] === 'Identity rule 2',
      ),
    );
    view
      .find(
        (node) => node.type === 'button' && node.props?.['aria-label'] === 'Edit identity rule 1',
      )
      .props.onClick();
    await settle();
    const allRequesters = view.find(
      (node) =>
        node.type === 'input' &&
        node.props?.name?.endsWith('-requester') &&
        node.props?.checked === false,
    );
    allRequesters.props.onChange();
    await settle();
    button('Done').props.onClick();
    await settle();
    await button('Save request permissions').props.onClick();
    await settle();
    assert.deepEqual(writes[1].delegation, [
      ...existing,
      { type: 'filter', requesterFilter: { kind: 'all', children: [] }, recipientFilter },
    ]);
    view
      .find(
        (node) => node.type === 'button' && node.props?.['aria-label'] === 'Remove identity rule 1',
      )
      .props.onClick();
    await settle();
    await button('Save request permissions').props.onClick();
    await settle();
    assert.deepEqual(writes.at(-1).delegation, existing);
  } finally {
    view.app.unmount();
  }
});

test('bulk tag dialog submits only the explicit selection with the chosen operation', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { activeElement: null };
  const writes = [],
    paths = [];
  const view = mount(
    ObjectTags,
    async (path, body) => {
      paths.push(path);
      if (body) {
        writes.push(body);
        return { changed: 1 };
      }
      return {
        items: [
          {
            id: 'emea',
            name: 'region:emea',
            usage: 42,
            permissions: [{ name: 'Regional readers', resource: 'identities' }],
          },
        ],
        total: 1,
        assigned: [],
        assignedTruncated: false,
      };
    },
    { resource: 'identities', objectIds: ['one', 'two'] },
  );
  try {
    await view.find((n) => n.type === 'button' && n.props.onClick?.name === 'show').props.onClick();
    await settle();
    assert.ok(paths[0].includes('internal-access/tag-options?'));
    view.find((n) => n.type === 'button' && n.props['aria-pressed'] === false).props.onClick();
    await settle();
    view.find((n) => n.type === 'select').props['onUpdate:modelValue']('remove');
    await settle();
    await view.find((n) => n.type === 'button' && n.props.onClick?.name === 'save').props.onClick();
    await settle();
    assert.deepEqual(writes, [
      { resource: 'identities', objectIds: ['one', 'two'], tagId: 'emea', operation: 'remove' },
    ]);
  } finally {
    view.app.unmount();
  }
});

test('page selection clears when results change and selects only visible IDs', async () => {
  const state = reactive({ ids: ['one', 'two'], selected: [], active: false });
  const app = renderer.createApp({
    render: () =>
      h(TagSelection, {
        request: async () => ({}),
        ids: state.ids,
        active: state.active,
        'onUpdate:active': (active) => {
          state.active = active;
        },
        modelValue: state.selected,
        resource: 'accounts',
        'onUpdate:modelValue': (ids) => {
          state.selected = ids;
        },
      }),
  });
  app.mount(element('root'));
  const find = (predicate) => nodes(app._instance.subTree).find(predicate);
  try {
    assert.equal(
      find((n) => n.type === 'input' && n.props.type === 'checkbox'),
      undefined,
    );
    find((n) => n.type === 'button' && n.props.onClick?.name === 'toggle').props.onClick();
    await settle();
    assert.equal(state.active, true);
    find((n) => n.type === 'input' && n.props.type === 'checkbox').props.onChange();
    await settle();
    assert.deepEqual([...state.selected], ['one', 'two']);
    state.ids = ['three'];
    await settle();
    assert.deepEqual([...state.selected], []);
    find((n) => n.type === 'input' && n.props.type === 'checkbox').props.onChange();
    await settle();
    find((n) => n.type === 'button' && n.props.onClick?.name === 'toggle').props.onClick();
    await settle();
    assert.equal(state.active, false);
    assert.deepEqual([...state.selected], []);
    assert.equal(
      find((n) => n.type === 'input' && n.props.type === 'checkbox'),
      undefined,
    );
  } finally {
    app.unmount();
  }
});

const InternalAccess = await compile(
  'features/security/views/InternalAccess.vue',
  'internal-access',
);
test('creating a permission from a tag preserves the tag and guides entitlement assignment', async () => {
  const writes = [];
  const tag = { id: 'emea', name: 'region:emea', object_count: 12, permission_count: 0 };
  const view = mount(InternalAccess, async (path, body) => {
    if (body) {
      writes.push({ path, body });
      return {};
    }
    if (path.startsWith('internal-access/objects/')) return { items: [], total: 0 };
    if (path.startsWith('internal-access/tag-options?')) return { items: [tag], total: 1 };
    return {
      platformApplication: { id: 'platform', name: 'Identitybox' },
      tags: [tag],
      assignments: [],
      objects: [],
      tagOffset: 0,
      tagLimit: 50,
      tagTotal: 1,
      assignmentOffset: 0,
      assignmentTotal: 0,
    };
  });
  try {
    await settle();
    view.find((n) => n.type === 'button' && n.children?.trim?.() === 'tags').props.onClick();
    await settle();
    await view
      .find((n) => n.type === 'button' && n.children?.trim?.() === 'Create permission')
      .props.onClick();
    await settle();
    const submit = view.find((n) => n.type === 'form' && n.props.onSubmit);
    await submit.props.onSubmit({ preventDefault() {} });
    await settle();
    assert.deepEqual(writes, [
      {
        path: 'internal-access/permissions',
        body: {
          name: 'Read applications tagged region:emea',
          resource: 'applications',
          scope: 'tag',
          tagId: 'emea',
        },
      },
    ]);
  } finally {
    view.app.unmount();
  }
});

const WorkflowBindings = await compile(
  'features/access-requests/components/WorkflowBindings.vue',
  'workflow-bindings',
);

test('workflow editor selects a workgroup and preserves workgroup notifications on save', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { getElementById: () => null, activeElement: null };
  const workflow = {
    id: 'workflow',
    name: 'Team review',
    active: true,
    version: 1,
    steps: [
      {
        type: 'approval',
        mode: 'parallel',
        parallelPolicy: 'first',
        approvers: [{ type: 'identity', identityId: 'person' }],
      },
      { type: 'notification', recipients: [{ type: 'workgroup', workgroupId: 'notify-team' }] },
    ],
  };
  const writes = [];
  const view = mount(
    WorkflowBuilder,
    async (path, body) => {
      if (!body) return { id: path.split('/').at(-1), displayName: 'Team', kind: 'workgroup' };
      writes.push(body);
      return { ...workflow, ...body, version: 2 };
    },
    { workflows: [workflow] },
  );
  try {
    view.find((node) => node.props?.['aria-label'] === 'Edit Team review').props.onClick();
    await settle();
    view
      .find((node) => node.props?.['aria-label'] === 'Configure step 1: approval')
      .props.onClick();
    await settle();
    const picker = view.find((node) => node.type?.__name === 'IdentitySelector');
    assert.equal(picker.props['include-workgroups'], true);
    picker.props['onUpdate:modelValue']('review-team');
    picker.props.onSelect({ id: 'review-team', kind: 'workgroup', displayName: 'Review team' });
    await settle();
    view.find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    await settle();
    assert.deepEqual(writes[0].steps[0].approvers, [
      { type: 'workgroup', workgroupId: 'review-team' },
    ]);
    assert.equal(writes[0].steps[0].parallelPolicy, 'first');
    assert.deepEqual(writes[0].steps[1].recipients, [
      { type: 'workgroup', workgroupId: 'notify-team' },
    ]);
  } finally {
    view.app.unmount();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

for (const targetType of ['role', 'authorization']) {
  test(`${targetType} details save grant and removal workflows independently`, async () => {
    const paths = [],
      writes = [];
    const view = mount(
      WorkflowBindings,
      async (path, body) => {
        paths.push(path);
        if (body) {
          writes.push(body);
          return { updated: 1 };
        }
        if (path.endsWith('/workflows'))
          return [
            { id: 'active', name: 'Review', active: true },
            { id: 'paused', name: 'Paused review', active: false },
          ];
        return {
          items: [{ id: 'target', workflowId: path.endsWith('action=grant') ? 'paused' : null }],
        };
      },
      { targetType, targetId: 'target' },
    );
    try {
      await settle();
      assert.ok(
        paths.some((path) => path.includes(`type=${targetType}&targetId=target&action=grant`)),
      );
      assert.ok(
        paths.some((path) => path.includes(`type=${targetType}&targetId=target&action=remove`)),
      );
      const selects = nodes(view.app._instance.subTree).filter((node) => node.type === 'select');
      assert.equal(selects[0].props['onUpdate:modelValue'] instanceof Function, true);
      assert.equal(selects[0].props['onUpdate:modelValue']('active'), 'active');
      await nextTick();
      view
        .find((node) => node.type === 'button' && node.children?.trim?.() === 'Save grant workflow')
        .props.onClick();
      await settle();
      assert.deepEqual(writes[0], {
        action: 'grant',
        bindings: [{ targetType, targetId: 'target', workflowId: 'active' }],
      });
      selects[1].props['onUpdate:modelValue']('active');
      await nextTick();
      view
        .find(
          (node) => node.type === 'button' && node.children?.trim?.() === 'Save removal workflow',
        )
        .props.onClick();
      await settle();
      assert.deepEqual(writes[1], {
        action: 'remove',
        bindings: [{ targetType, targetId: 'target', workflowId: 'active' }],
      });
      selects[0].props['onUpdate:modelValue']('');
      await nextTick();
      view
        .find((node) => node.type === 'button' && node.children?.trim?.() === 'Save grant workflow')
        .props.onClick();
      await settle();
      assert.equal(writes[2].bindings[0].workflowId, null);
      assert.equal(writes.length, 3);
    } finally {
      view.app.unmount();
    }
  });
}

const AccountAttributeInput = await compile(
  'shared/components/AccountAttributeInput.vue',
  'account-attribute-input',
);
test('account attribute input searches schema labels and preserves escaped paths and custom values', async () => {
  const state = reactive({
    modelValue: 'saved/custom',
    options: [
      { label: 'Department', value: 'profile/department' },
      { label: 'Cost centre', value: 'cost~1centre~0code' },
    ],
  });
  const view = mount(AccountAttributeInput, null, {
    ...state,
    'onUpdate:modelValue': (value) => (state.modelValue = value),
  });
  try {
    assert.equal(state.modelValue, 'saved/custom');
    const toggle = () =>
      view.find((node) => node.type === 'button' && node.props?.['aria-controls']);
    toggle().props.onClick();
    await nextTick();
    const search = () =>
      view.find((node) => node.type === 'input' && node.props?.type === 'search');
    search().props['onUpdate:modelValue']('COST');
    await nextTick();
    const choices = () =>
      nodes(view.app._instance.subTree).filter(
        (node) => node.type === 'button' && !node.props?.['aria-controls'],
      );
    assert.equal(choices().length, 1);
    choices()[0].props.onClick();
    await nextTick();
    assert.equal(state.modelValue, 'cost~1centre~0code');
    assert.equal(toggle().props['aria-expanded'], false);
    toggle().props.onClick();
    await nextTick();
    search().props['onUpdate:modelValue']('profile/');
    await nextTick();
    assert.equal(choices().length, 1);
    search().props['onUpdate:modelValue']('missing');
    await nextTick();
    assert.equal(choices().length, 0);
    view
      .find((node) => node.type === 'input' && node.props?.type !== 'search')
      .props['onUpdate:modelValue']('new/custom');
    assert.equal(state.modelValue, 'new/custom');
  } finally {
    view.app.unmount();
  }
});

test('application selector retains an off-page selection while paging bounded results', async () => {
  const Component = await compile('shared/components/ApplicationSelector.vue');
  const calls = [];
  const view = mount(
    Component,
    async (path) => {
      calls.push(path);
      if (path === 'applications/selected') return { id: 'selected', name: 'Selected application' };
      const query = new URLSearchParams(path.split('?')[1]);
      assert.equal(query.get('limit'), '25');
      const offset = Number(query.get('offset'));
      return {
        items: [{ id: `page-${offset}`, name: `Application ${offset}` }],
        total: 50,
        offset,
        limit: 25,
      };
    },
    { modelValue: 'selected' },
  );
  try {
    await settle();
    const values = () =>
      nodes(view.app._instance.subTree)
        .filter((n) => n.type === 'option')
        .map((n) => n.props?.value);
    assert.ok(values().includes('selected'));
    const pager = view.find((n) => n.component?.props?.limit === 25);
    pager.props.onPage(25);
    await settle();
    assert.ok(values().includes('page-25'));
    assert.ok(values().includes('selected'));
    assert.ok(calls.some((path) => path.includes('offset=25')));
  } finally {
    view.app.unmount();
  }
});
