import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, reactive, nextTick, ref } from 'vue';
import { compile, compileExports } from './support/compile-vue.mjs';
import { element, renderer, flatten } from './support/vue-host.mjs';
const Component = await compile('features/applications/components/ConnectorSettings.vue');
const { settingsConnectorManifests, settingsDefaults } = await compileExports(
  "export { settingsConnectorManifests, settingsDefaults } from '../../api/src/modules/applications/connectors/definitions/catalog';",
);
for (const manifest of settingsConnectorManifests) {
  test(`${manifest.id}: setup fields, credential editor, defaults and operation capabilities`, async () => {
    const state = reactive({
      modelValue: settingsDefaults(manifest.id),
      secret: '',
      credentialSource: 'local',
      credentialReference: { provider: '', secret: '' },
      section: 'connection',
    });
    const root = element('root');
    const app = renderer.createApp({
      setup: () => () =>
        h(Component, {
          type: manifest.id,
          existing: false,
          disabled: false,
          ...state,
          'onUpdate:modelValue': (v) => {
            state.modelValue = v;
          },
          'onUpdate:secret': (v) => {
            state.secret = v;
          },
          'onUpdate:credentialSource': (v) => {
            state.credentialSource = v;
          },
          'onUpdate:credentialReference': (v) => {
            state.credentialReference = v;
          },
        }),
    });
    app.mount(root);
    for (const field of manifest.fields.filter(
      (field) => !field.when || state.modelValue.settings[field.when.key] === field.when.value,
    ))
      assert.ok(root.textContent.includes(field.label));
    assert.ok(root.textContent.includes(manifest.credentialLabel));
    const password = flatten(root).find(
      (n) => (n.tag === 'input' && n.props.type === 'password') || n.tag === 'textarea',
    );
    assert.ok(password);
    password.value = 'new-secret';
    (password.props.onInput ?? password.listeners.input)({ target: password });
    await nextTick();
    assert.equal(state.secret, 'new-secret');
    const first = flatten(root).find((n) => n.tag === 'input' && n.props.autocomplete === 'off');
    if (first) {
      first.props.onInput({ target: { value: 'edited' } });
      const field = manifest.fields.find(
        (field) =>
          !field.choices &&
          (!field.when || state.modelValue.settings[field.when.key] === field.when.value),
      );
      assert.equal(state.modelValue.settings[field.key], 'edited');
    }
    state.section = 'operations';
    await nextTick();
    assert.equal(flatten(root).filter((n) => n.tag === 'li').length, manifest.actions.length);
    assert.ok(
      !flatten(root).some(
        (n) => (n.tag === 'input' && n.props.type === 'password') || n.tag === 'textarea',
      ),
    );
    app.unmount();
  });
}

test('the complete connector catalog bundles for a browser without server dependencies', async () => {
  const { build } = await import('esbuild');
  const result = await build({
    entryPoints: [
      new URL(
        '../../api/src/modules/applications/connectors/definitions/catalog.ts',
        import.meta.url,
      ).pathname,
    ],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    write: false,
    metafile: true,
  });
  const inputs = Object.keys(result.metafile.inputs);
  assert.ok(inputs.every((path) => path.endsWith('/manifest.ts') || path.endsWith('/catalog.ts')));
  const { connectorTypes, selectableConnectorManifests } = await compileExports(
    "export { connectorTypes, selectableConnectorManifests } from '../../api/src/modules/applications/connectors/definitions/catalog';",
  );
  assert.equal(connectorTypes.length, 33);
  for (const type of ['csv', 'entra', 'scim', 'webservices'])
    assert.ok(selectableConnectorManifests.some((m) => m.id === type));
  assert.ok(!selectableConnectorManifests.some((m) => m.id === 'platform'));
});

test('native provisioning pickers offer escaped nested fields while legacy targets retain literal keys', async () => {
  const { useApplicationProvisioning } = await compileExports(
    "export { useApplicationProvisioning } from './features/applications/use-application-provisioning';",
  );
  const selected = ref({
    id: 'application',
    connectorType: 'okta',
    connectorConfig: settingsDefaults('okta'),
    accountSchema: [
      {
        accountType: 'user',
        attributes: [
          {
            path: ['attributes', 'profile'],
            label: 'Profile',
            dataType: 'object',
            multiValued: false,
          },
          {
            path: ['attributes', 'profile', 'login'],
            label: 'Login',
            dataType: 'string',
            multiValued: false,
          },
          {
            path: ['attributes', 'literal/field'],
            label: 'Literal',
            dataType: 'string',
            multiValued: false,
          },
        ],
      },
    ],
  });
  const state = useApplicationProvisioning(
    async () => {
      throw new Error('No request should be made');
    },
    selected,
    ref([]),
    ref(''),
    async (work) => work(),
  );
  assert.deepEqual(state.provisioningTargetOptions.value.map((field) => field.value).sort(), [
    'literal~1field',
    'profile',
    'profile/login',
  ]);
  selected.value.connectorType = 'webservices';
  assert.deepEqual(state.provisioningTargetOptions.value.map((field) => field.value).sort(), [
    'literal/field',
    'profile',
  ]);
});
