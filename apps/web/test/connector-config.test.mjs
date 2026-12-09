import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, nextTick, reactive } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, renderer, flatten } from './support/vue-host.mjs';

const compileComponent = (component) =>
  compile(`features/applications/components/${component}.vue`);
const Component = await compileComponent('RemoteConnectorConfig');
const TypesComponent = await compileComponent('ApplicationObjectTypes');

function mount(type, options = {}) {
  const state = reactive({
    scim: {
      baseUrl: 'https://service.test/scim',
      auth: 'bearer',
      usersPath: 'Users',
      groupsPath: 'Groups',
      pageSize: 100,
      aggregateGroups: true,
    },
    entra: {
      directoryId: 'directory',
      clientId: 'client',
      userProperties: [],
      groupProperties: [],
    },
    web: {
      baseUrl: 'https://service.test/api',
      auth: 'bearer',
      operations: {},
    },
    secret: '',
    credentialSource: 'local',
    credentialReference: { provider: '', secret: '' },
    ...(options.web ? { web: options.web } : {}),
  });
  const root = element('root');
  const app = renderer.createApp({
    setup: () => () =>
      h(Component, {
        type,
        request: options.request,
        existing: !!options.existing,
        disabled: false,
        writeback: options.writeback,
        ...state,
        'onUpdate:scim': (value) => {
          state.scim = value;
        },
        'onUpdate:entra': (value) => {
          state.entra = value;
        },
        'onUpdate:web': (value) => {
          state.web = value;
        },
        'onUpdate:credentialSource': (value) => {
          state.credentialSource = value;
        },
        'onUpdate:credentialReference': (value) => {
          state.credentialReference = value;
        },
        'onUpdate:secret': (value) => {
          state.secret = value;
        },
      }),
  });
  app.provide('credentialProviderRequest', async () => ({
    items: [
      { id: 'production-azure', name: 'Production vault', linked: true, secrets: ['hr-connector'] },
      { id: 'unlinked', name: 'Removed vault', linked: false, secrets: ['other'] },
    ],
  }));
  app.mount(root);
  const findLabel = (label, tag) => {
    const field = flatten(root).find(
      (node) => node.tag === 'label' && node.textContent.startsWith(label),
    );
    assert.ok(field, `Missing ${label} label`);
    const control = flatten(field).find((node) => node.tag === tag);
    assert.ok(control);
    return control;
  };
  return {
    root,
    state,
    app,
    async tab(name) {
      const button = flatten(root).find(
        (node) => node.tag === 'button' && node.textContent === name,
      );
      assert.ok(button);
      button.props.onClick();
      await nextTick();
    },
    async change(label, value) {
      if (label === 'Operation') {
        const row = flatten(root).find(
          (node) => node.tag === 'button' && node.props['data-operation'] === value,
        );
        assert.ok(row, `Missing operation ${value}`);
        row.props.onClick();
        await nextTick();
        return;
      }
      const control = findLabel(label, 'select');
      control.value = value;
      control.options.forEach((option) => {
        option.selected = (option._value ?? option.textContent) === value;
      });
      (control.props.onChange ?? control.listeners.change)({ target: control });
      await nextTick();
    },
    async input(label, value) {
      const control = findLabel(label, 'input');
      control.value = value;
      (control.props.onInput ?? control.listeners.input)({ target: control });
      await nextTick();
    },
  };
}

for (const type of ['scim', 'entra', 'webservices']) {
  test(`${type}: shared operation editor configures every account lifecycle action`, async () => {
    const editor = mount(type);
    try {
      await editor.tab('Operations');
      for (const action of ['create', 'update', 'enable', 'disable', 'delete']) {
        await editor.change('Operation', action);
        await editor.change('Execution', 'custom');
        await editor.input('Resource path', `custom/${action}/{externalId}`);
        const config =
          type === 'scim'
            ? editor.state.scim
            : type === 'entra'
              ? editor.state.entra
              : editor.state.web;
        assert.equal(config.operations[action].enabled, true);
        assert.equal(config.operations[action].path, `custom/${action}/{externalId}`);
        await editor.change('Execution', 'disabled');
        const disabled =
          type === 'scim'
            ? editor.state.scim
            : type === 'entra'
              ? editor.state.entra
              : editor.state.web;
        assert.equal(disabled.operations[action].enabled, false);
        await editor.change('Execution', 'custom');
        const updated =
          type === 'scim'
            ? editor.state.scim
            : type === 'entra'
              ? editor.state.entra
              : editor.state.web;
        assert.equal(updated.operations[action].path, `custom/${action}/{externalId}`);
      }
    } finally {
      editor.app.unmount();
    }
  });
}

test('Entra shared connection fields update dedicated settings without losing operation overrides', async () => {
  const editor = mount('entra');
  try {
    await editor.tab('Operations');
    await editor.change('Operation', 'create');
    await editor.change('Execution', 'disabled');
    await editor.tab('Connection');
    await editor.input('Application (client) ID', 'rotated-client');
    await editor.input('Directory (tenant) ID', 'new-directory');
    assert.equal(editor.state.entra.clientId, 'rotated-client');
    assert.equal(editor.state.entra.directoryId, 'new-directory');
    assert.equal(editor.state.entra.operations.create.enabled, false);
  } finally {
    editor.app.unmount();
  }
});

test('CSV write-back uses the shared operations editor and keeps file imports separate', async () => {
  const editor = mount('webservices', {
    writeback: true,
    web: {
      baseUrl: 'https://service.test/scim',
      auth: 'bearer',
      operations: {},
      protocol: {
        type: 'scim',
        version: 1,
        usersPath: 'Users',
        groupsPath: 'Groups',
        pageSize: 100,
        aggregateGroups: true,
      },
    },
  });
  try {
    await editor.tab('Operations');
    const operations = flatten(editor.root).filter(
      (node) => node.tag === 'button' && node.props['data-operation'],
    );
    assert.ok(operations.some((node) => node.props['data-operation'] === 'create'));
    assert.ok(!operations.some((node) => node.props['data-operation'] === 'aggregate'));
    await editor.change('Execution', 'disabled');
    assert.equal(editor.state.web.operations.create.enabled, false);
  } finally {
    editor.app.unmount();
  }
});

test('restoring an inherited operation requires confirmation and removes only its override', async () => {
  const previousWindow = globalThis.window;
  let confirmed = false;
  globalThis.window = { confirm: () => confirmed };
  const editor = mount('scim');
  try {
    await editor.tab('Operations');
    await editor.change('Operation', 'create');
    await editor.change('Execution', 'custom');
    await editor.input('Resource path', 'custom-create');
    await editor.change('Execution', 'default');
    assert.equal(editor.state.scim.operations.create.path, 'custom-create');
    confirmed = true;
    await editor.change('Execution', 'default');
    assert.equal(editor.state.scim.operations.create, undefined);
    assert.equal(editor.state.scim.usersPath, 'Users');
  } finally {
    editor.app.unmount();
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('object types editor isolates settings by type, preserves CSV mappings and exposes native Entra collections', async () => {
  const state = reactive({
    modelValue: {
      accounts: [{ key: 'user', label: 'Users' }],
      entitlements: [{ key: 'group', label: 'Groups' }],
    },
    columns: [],
    accountTypeColumn: '',
    accountSchema: [],
  });
  const root = element('root');
  const app = renderer.createApp({
    setup: () => () =>
      h(TypesComponent, {
        ...state,
        csv: true,
        disabled: false,
        remote: {
          baseUrl: 'https://graph.microsoft.com/v1.0',
          auth: 'oauth2',
          operations: {},
          protocol: { type: 'entra', version: 1, userProperties: [], groupProperties: [] },
        },
        'onUpdate:modelValue': (value) => {
          state.modelValue = value;
        },
        'onUpdate:accountSchema': (value) => {
          state.accountSchema = value;
        },
        'onUpdate:columns': (value) => {
          state.columns = value;
        },
        'onUpdate:accountTypeColumn': (value) => {
          state.accountTypeColumn = value;
        },
      }),
  });
  app.mount(root);
  async function click(text) {
    const node = flatten(root).find(
      (n) =>
        n.tag === 'button' &&
        (n.props['aria-label'] === text ||
          n.textContent.trim().replace(/\s+/g, ' ').startsWith(text)),
    );
    assert.ok(node, text);
    node.props.onClick();
    await nextTick();
  }
  async function change(label, value, tag = 'select') {
    const field = flatten(root).find(
      (n) => n.tag === 'label' && n.textContent.trim().replace(/\s+/g, ' ').startsWith(label),
    );
    assert.ok(field, label);
    const control = flatten(field).find((n) => n.tag === tag);
    control.value = value;
    if (tag === 'select')
      control.options.forEach((o) => {
        o.selected = (o._value ?? o.textContent) === value;
      });
    const event = tag === 'select' ? 'change' : 'input';
    (control.props[tag === 'select' ? 'onChange' : 'onInput'] ?? control.listeners[event])({
      target: control,
    });
    await nextTick();
  }
  try {
    assert.ok(!flatten(root).some((node) => node.props['aria-label'] === 'Add account type'));
    await click('Configure multiple account types');
    await click('Add account type');
    await click('Custom type');
    assert.equal(state.modelValue.accounts[1].correlate, false);
    assert.equal(state.modelValue.accounts[1].accountKind, 'service');
    assert.ok(
      flatten(root).some((node) => node.tag === 'input' && node.focused && node.selectedText),
    );
    await change('Display name', 'Automation', 'input');
    await change('Account type column', 'account_type', 'input');
    await change('Collection', 'entra-service-principals');
    assert.equal(state.modelValue.accounts[1].collection, 'entra-service-principals');
    await click('Attributes');
    await change('Field path', 'attributes/clientId', 'input');
    await click('Add attribute');
    assert.equal(state.accountSchema[0].accountType, 'service_account');
    assert.equal(state.accountSchema[0].attributes[0].path[1], 'clientId');
    await click('Settings');
    const keyField = flatten(root).find(
      (n) => n.tag === 'label' && n.textContent.trim().startsWith('Stable type key'),
    );
    const keyInput = flatten(keyField).find((n) => n.tag === 'input');
    keyInput.value = 'user';
    keyInput.props.onChange({ target: keyInput });
    await nextTick();
    assert.equal(state.modelValue.accounts[1].key, 'service_account');
    assert.ok(keyInput.props.validationMessage);
    keyInput.value = 'automation';
    keyInput.props.onChange({ target: keyInput });
    await nextTick();
    assert.equal(state.modelValue.accounts[1].key, 'automation');
    assert.equal(state.accountSchema[0].accountType, 'automation');
    await click('Collection and operations');
    assert.ok(!flatten(root).some((n) => n.tag === 'option' && n.props.value === 'aggregate'));
    await click('Entitlement types');
    await click('Add entitlement type');
    await click('Custom type');
    await change('Membership column', 'roles', 'input');
    await change('Value separator', ';', 'input');
    assert.deepEqual([...state.columns], [{ type: 'role', column: 'roles', separator: ';' }]);
    await click('Attributes');
    await change('Field path', 'attributes/scope', 'input');
    await click('Add attribute');
    assert.equal(state.modelValue.entitlements[1].schema[0].path[1], 'scope');
    assert.equal(state.accountSchema[0].attributes.length, 1);
    await click('Account types');
    assert.equal(state.modelValue.accounts[1].label, 'Automation');
    assert.equal(state.modelValue.entitlements[1].label, 'Roles');
    assert.equal(state.accountTypeColumn, 'account_type');
    await click('Automation');
    assert.ok(
      flatten(root).some((n) => n.tag === 'code' && n.textContent === 'attributes/clientId'),
    );
    await click('Entitlement types');
    await click('Add entitlement type');
    await click('Licenses');
    assert.ok(
      state.modelValue.entitlements.some(
        (t) => t.collection === 'entra-licenses' && t.key === 'license',
      ),
    );
  } finally {
    app.unmount();
  }
});

for (const type of ['scim', 'entra', 'webservices']) {
  test(`${type}: external credentials select linked providers and approved secrets`, async () => {
    const editor = mount(type);
    try {
      assert.ok(
        flatten(editor.root).some((node) => node.tag === 'input' && node.props.type === 'password'),
      );
      await editor.change('Credential storage', 'external');
      assert.ok(
        !flatten(editor.root).some(
          (node) => node.tag === 'input' && node.props.type === 'password',
        ),
      );
      await nextTick();
      await editor.change('Credential provider', 'production-azure');
      await editor.change('Secret', 'hr-connector');
      assert.ok(
        !flatten(editor.root).some(
          (node) => node.tag === 'option' && node.textContent === 'Removed vault',
        ),
      );
      assert.equal(editor.state.credentialReference.provider, 'production-azure');
      assert.equal(editor.state.credentialReference.secret, 'hr-connector');
      await editor.change('Credential storage', 'local');
      assert.ok(
        flatten(editor.root).some((node) => node.tag === 'input' && node.props.type === 'password'),
      );
    } finally {
      editor.app.unmount();
    }
  });
}

test('schema editor validates paths, prevents duplicates and supports searched manual definitions', async () => {
  const SchemaEditor = await compileComponent('AccountSchemaEditor', 'account-schema');
  const state = reactive({ schema: [] });
  const root = element('root');
  const app = renderer.createApp({
    setup: () => () =>
      h(SchemaEditor, {
        modelValue: state.schema,
        'onUpdate:modelValue': (value) => {
          state.schema = value;
        },
        disabled: false,
      }),
  });
  app.mount(root);
  const field = (label, tag = 'input') =>
    flatten(
      flatten(root).find((node) => node.tag === 'label' && node.textContent.startsWith(label)),
    ).find((node) => node.tag === tag);
  const set = async (label, value) => {
    const input = field(label);
    input.value = value;
    input.listeners.input({ target: input });
    await nextTick();
  };
  const click = async (text) => {
    flatten(root)
      .find((node) => node.tag === 'button' && node.textContent.trim() === text)
      .props.onClick();
    await nextTick();
  };
  try {
    await set('Field path', 'attributes/mail');
    await set('Label', 'Email');
    await click('Add attribute');
    assert.deepEqual([...state.schema[0].path], ['attributes', 'mail']);
    await set('Field path', 'attributes/mail');
    await click('Add attribute');
    assert.equal(state.schema.length, 1);
    assert.ok(
      flatten(root).some(
        (node) => node.props.role === 'alert' && node.textContent.includes('already defined'),
      ),
    );
    await set('Field path', 'attributes/__proto__');
    await click('Add attribute');
    assert.equal(state.schema.length, 1);
    await set('Field path', 'attributes/appId');
    await click('Add attribute');
    assert.equal(state.schema.length, 2);
    await set('Find an attribute', 'missing');
    assert.equal(
      flatten(root).some((node) => node.tag === 'code'),
      false,
    );
    await set('Find an attribute', 'appId');
    await click('Remove');
    assert.equal(state.schema.length, 1);
    assert.equal(state.schema[0].label, 'Email');
  } finally {
    app.unmount();
  }
});

test('provisioning policy lists actions and preserves per-action mappings and links to lifecycle administration', async () => {
  const Editor = await compileComponent('ProvisioningPolicyEditor', 'provisioning-policy');
  const state = reactive({
    policy: {
      enabled: false,
      accountType: 'user',
      mappings: { create: [], update: [], enable: [], disable: [], delete: [] },
    },
    ready: true,
  });
  let saves = 0;
  let connections = 0;
  const root = element('root');
  const app = renderer.createApp({
    setup: () => () =>
      h(Editor, {
        modelValue: state.policy,
        'onUpdate:modelValue': (value) => {
          state.policy = value;
        },
        accountTypes: [
          { key: 'user', label: 'User accounts' },
          { key: 'service', label: 'Service accounts' },
        ],
        sourceOptions: [{ label: 'Email', path: ['identity', 'email'] }],
        targetOptions: [{ value: 'userName', label: 'Username' }],
        actionStates: {
          create: 'Enabled',
          update: 'Enabled',
          enable: 'Enabled',
          disable: 'Disabled',
          delete: 'Needs connection setup',
        },
        connectionReady: state.ready,
        disabled: false,
        entra: false,
        onSave: () => {
          saves++;
        },
        onConnection: () => {
          connections++;
        },
      }),
  });
  app.mount(root);
  const button = (text) =>
    flatten(root).find(
      (node) =>
        node.tag === 'button' && node.textContent.trim().replace(/\s+/g, ' ').startsWith(text),
    );
  const click = async (text) => {
    assert.ok(button(text), text);
    button(text).props.onClick();
    await nextTick();
  };
  const control = (label, tag = 'input') =>
    flatten(
      flatten(root).find((node) => node.tag === 'label' && node.textContent.includes(label)),
    ).find((node) => node.tag === tag);
  try {
    assert.equal(flatten(root).filter((node) => node.tag === 'select').length, 0);
    assert.ok(flatten(root).some((node) => node.tag === 'a' && node.props.href === '#lifecycle'));
    assert.equal(flatten(root).filter((node) => node.props['data-policy-action']).length, 5);
    assert.equal(root.textContent.includes('Who does this policy apply to?'), false);
    assert.ok(root.textContent.includes('No field mappings for this action'));
    assert.ok(root.textContent.includes('Update account'));
    await click('Create account');
    await click('Add field mapping');
    const target = control('Target account attribute');
    assert.ok(target.props.list);
    await click('Choose attribute');
    await click('Username (userName)');
    assert.equal(state.policy.mappings.create[0].target, 'userName');
    await click('Update account');
    assert.ok(root.textContent.includes('No field mappings for this action'));
    await click('Add field mapping');
    assert.equal(state.policy.mappings.update.length, 1);
    await click('Create account');
    assert.ok(root.textContent.includes('userName'));
    assert.equal(
      flatten(root).some(
        (node) =>
          node.tag === 'select' &&
          node.options.some((option) => option.textContent.includes('Select a schema field')),
      ),
      false,
    );
    await click('userName');
    assert.equal(control('Target account attribute').value, 'userName');
    const custom = control('Target account attribute');
    custom.value = 'legacyField';
    custom.listeners.input({ target: custom });
    await nextTick();
    assert.equal(control('Target account attribute').value, 'legacyField');
    assert.equal(state.policy.mappings.create[0].target, 'legacyField');
    await click('Remove field mapping');
    assert.equal(state.policy.mappings.create.length, 0);
    assert.equal(state.policy.mappings.update.length, 1);
    await click('Delete account');
    assert.ok(root.textContent.includes('Needs connection setup'));
    await click('Open operations');
    assert.equal(connections, 1);
    assert.equal(state.policy.accountType, 'user');
    state.ready = false;
    await nextTick();
    assert.equal(flatten(root).find((node) => node.props.role === 'switch').props.disabled, true);
    assert.ok(root.textContent.includes('save your policy as a draft'));
    await click('Save provisioning policies');
    assert.equal(saves, 1);
    assert.equal(state.policy.mappings.update.length, 1);
  } finally {
    app.unmount();
  }
});

test('operations list edits account and entitlement aggregation independently and preserves drafts', async () => {
  const editor = mount('webservices');
  const selectRow = async (key) => {
    const row = flatten(editor.root).find(
      (node) => node.tag === 'button' && node.props['data-operation-row'] === key,
    );
    assert.ok(row, key);
    row.props.onClick();
    await nextTick();
  };
  try {
    await editor.tab('Operations');
    await selectRow('accounts/user/aggregate');
    await editor.change('Execution', 'custom');
    await editor.input('Resource path', 'people');
    await selectRow('entitlements/group/aggregate');
    await editor.change('Execution', 'custom');
    await editor.input('Resource path', 'groups');
    assert.equal(editor.state.web.objectTypes.accounts[0].operations.aggregate.path, 'people');
    assert.equal(editor.state.web.objectTypes.entitlements[0].operations.aggregate.path, 'groups');
    assert.equal(editor.state.web.operations.aggregate, undefined);
    await selectRow('accounts/user/aggregate');
    const field = flatten(editor.root).find(
      (node) => node.tag === 'label' && node.textContent.startsWith('Resource path'),
    );
    assert.equal(flatten(field).find((node) => node.tag === 'input').value, 'people');
    assert.equal(
      flatten(editor.root).find(
        (node) => node.props['data-operation-row'] === 'accounts/user/aggregate',
      ).props['aria-current'],
      'true',
    );
    await editor.change('Operation', 'create');
    await editor.change('Execution', 'custom');
    await editor.input('Resource path', 'create-person');
    assert.equal(editor.state.web.operations.create.path, 'create-person');
    assert.equal(editor.state.web.objectTypes.accounts[0].operations.aggregate.path, 'people');
  } finally {
    editor.app.unmount();
  }
});

test('generic type mapping and typed write overrides remain independently editable', async () => {
  const editor = mount('webservices', {
    web: {
      baseUrl: 'https://service.test/api',
      auth: 'none',
      operations: {},
      objectTypes: {
        accounts: [
          { key: 'user', label: 'Users' },
          { key: 'service', label: 'Services' },
        ],
        entitlements: [{ key: 'group', label: 'Groups' }],
      },
    },
  });
  const row = async (key) => {
    flatten(editor.root)
      .find((n) => n.props['data-operation-row'] === key)
      .props.onClick();
    await nextTick();
  };
  try {
    await editor.tab('Operations');
    await row('combined');
    await editor.change('Execution', 'custom');
    const toggle = flatten(editor.root).find(
      (n) => n.tag === 'label' && n.textContent.includes('Map accounts to types'),
    );
    flatten(toggle)
      .find((n) => n.tag === 'input')
      .props.onChange({ target: { checked: true } });
    await nextTick();
    await editor.input('Account type source field', 'attributes/category');
    await editor.change('Default account type', 'service');
    assert.equal(editor.state.web.operations.aggregate.typeMapping.accounts.defaultType, 'service');
    await row('generic/create');
    await editor.change('Execution', 'custom');
    await editor.input('Resource path', 'all-accounts');
    await row('accounts/service/create');
    assert.ok(editor.root.textContent.includes('Use the generic request'));
    await editor.change('Execution', 'custom');
    await editor.input('Resource path', 'services');
    assert.equal(editor.state.web.objectTypes.accounts[1].operations.create.path, 'services');
    assert.equal(editor.state.web.operations.create.path, 'all-accounts');
    await row('accounts/user/create');
    await editor.change('Execution', 'disabled');
    assert.equal(editor.state.web.objectTypes.accounts[0].operations.create.enabled, false);
    assert.equal(editor.state.web.operations.create.enabled, true);
    assert.equal(
      editor.state.web.operations.aggregate.typeMapping.accounts.attribute,
      'attributes/category',
    );
  } finally {
    editor.app.unmount();
  }
});

test('Entra authentication switches to federation, clears pending secrets and preserves editable aliases', async () => {
  const editor = mount('entra');
  try {
    editor.state.secret = 'pending-secret';
    editor.state.credentialReference = { provider: 'provider', secret: 'alias' };
    await editor.change('Authentication', 'federated');
    assert.equal(editor.state.entra.workloadIdentity, 'identitybox');
    await editor.change('Authentication', 'external');
    assert.equal(editor.state.entra.workloadIdentity, 'default');
    assert.equal(editor.state.secret, '');
    assert.deepEqual({ ...editor.state.credentialReference }, { provider: '', secret: '' });
    await editor.input('Workload identity alias', '');
    assert.equal(editor.state.entra.workloadIdentity, '');
    await editor.input('Workload identity alias', 'production');
    assert.equal(editor.state.entra.workloadIdentity, 'production');
    await editor.change('Authentication', 'secret');
    assert.equal(editor.state.entra.workloadIdentity, undefined);
  } finally {
    editor.app.unmount();
  }
});

test('Entra displays tenant-bound trust values from deployment metadata', async () => {
  const editor = mount('entra', {
    request: async (path) => {
      assert.equal(path, 'connectors/entra/federation');
      return {
        available: true,
        issuer: 'https://example.test/auth/workload',
        tenant: 'TENANT',
        audience: 'api://AzureADTokenExchange',
      };
    },
  });
  try {
    await nextTick();
    await editor.change('Authentication', 'federated');
    const inputValue = (label) => {
      const field = flatten(editor.root).find(
        (node) => node.tag === 'label' && node.textContent.startsWith(label),
      );
      assert.ok(field, label);
      return flatten(field).find((node) => node.tag === 'input').props.value;
    };
    assert.equal(inputValue('Issuer'), 'https://example.test/auth/workload');
    assert.equal(
      inputValue('Subject identifier'),
      'identitybox:tenant:tenant:entra:directory:client',
    );
    assert.equal(inputValue('Audience'), 'api://AzureADTokenExchange');
  } finally {
    editor.app.unmount();
  }
});
