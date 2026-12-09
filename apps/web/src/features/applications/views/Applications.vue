<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import { useDraft } from '../../../shared/composables/use-draft';
import EditorActions from '../../../shared/components/EditorActions.vue';
import { usePagedQuery } from '../../../shared/composables/use-paged-query';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import FormField from '../../../shared/components/FormField.vue';
import { entraConfiguration } from '../../../../../api/src/modules/applications/connectors/definitions/entra/web-configuration';
import ConnectorSettings from '../components/ConnectorSettings.vue';
import {
  selectableConnectorManifests,
  connectorManifest,
  settingsDefaults,
  isSettingsConnectorType,
} from '../../../../../api/src/modules/applications/connectors/definitions/catalog';
import type { SettingsConfig } from '../../../../../api/src/modules/applications/connectors/definitions/types';

import HistoryLink from '../../../shared/components/HistoryLink.vue';
import { useMutation } from '../../../shared/composables/use-mutation';
import type { Application } from '../application';
import { useApplicationProvisioning } from '../use-application-provisioning';
import type { ApiRequest } from '../../../shared/api/api-client';

import ProvisioningPolicyTabs from '../components/ProvisioningPolicyTabs.vue';
import AccountAttributeInput from '../../../shared/components/AccountAttributeInput.vue';
import ObjectTags from '../../../shared/components/ObjectTags.vue';
import TagSelection from '../../../shared/components/TagSelection.vue';
import { collectInventoryExport, type InventoryExportKind } from '../inventory-export';
import {
  type AccountSchema,
  accountAttributeOptions,
  schemaPath,
} from '../../../../../api/src/contracts/account-schema';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import ProvisioningOrigin from '../../../shared/components/ProvisioningOrigin.vue';
import ApplicationObjectTypesEditor from '../components/ApplicationObjectTypes.vue';
import {
  objectTypes,
  type ApplicationObjectTypes,
} from '../../../../../api/src/contracts/application-object-types';
import { scimConfiguration } from '../../../../../api/src/contracts/connector-configuration';
import RemoteConnectorConfig from '../components/RemoteConnectorConfig.vue';
import type {
  ScimConfig,
  WebServicesConfig,
  RemoteAction,
} from '../../../../../api/src/modules/applications/connectors/remote-config';
import {
  accountActions,
  operationAvailable,
} from '../../../../../api/src/contracts/connector-configuration';
import ProvisioningPolicyEditor from '../components/ProvisioningPolicyEditor.vue';
import type { ProvisionAction } from '../provisioning-policy';
import ApplicationDetailsEditor from '../components/ApplicationDetailsEditor.vue';
import { computed, watch, nextTick, onMounted, onUnmounted, ref } from 'vue';
import type { AuthoritativeSourceConfig } from '../../../../../api/src/modules/applications/authoritative-source.types';
import type { CorrelationConfig } from '../../../../../api/src/modules/applications/correlation.types';
import type { CsvConfig } from '../../../../../api/src/modules/applications/connectors/definitions/csv/configuration';
import type { EntraConfig } from '../../../../../api/src/modules/applications/connectors/definitions/entra/configuration';
const tagSelection = ref<string[]>([]);
const tagging = ref(false);
const props = defineProps<{
  request: ApiRequest;
}>();
type AggregationRun = {
  id: string;
  status: string;
  created_at: string;
  error: string | null;
  account_count: number;
  authorization_count: number;
  membership_count: number;
  identities?: { created: number; updated: number };
  correlation?: { linked: number; unmatched: number; ambiguous: number };
};
type Inventory = {
  accountCount: number;
  authorizationCount: number;
  runs: AggregationRun[];
};
const identityTypes = ref<
  { key: string; displayName: string; category?: string; statuses?: string[] }[]
>([]);
const correlationIdentityAttributes = ref<{ key: string; displayName: string }[]>([]);
const correlationIdentityOptions = computed(() => [
  ...Object.entries({
    id: 'Identity ID',
    displayName: 'Display name',
    email: 'Email',
    externalId: 'External ID',
    source: 'Source',
    kind: 'Identity type',
  }).map(([value, label]) => ({ value, label: label + ' · core field' })),
  ...correlationIdentityAttributes.value.map((attribute) => ({
    value: pathText(['attributes', attribute.key]),
    label: attribute.displayName + ' (' + attribute.key + ')',
  })),
]);
const accountSchema = ref<AccountSchema>([]);
const sourceAccountOptions = computed(() =>
  accountAttributeOptions(accountSchema.value)
    .filter((field) => field.path[0] === 'attributes')
    .map((field) => ({ label: field.label, value: schemaPath(field.path.slice(1)) })),
);
const schemaFile = ref<File | null>(null);
const correlationAccountOptions = computed(() =>
  accountAttributeOptions(accountSchema.value).filter(
    (field) =>
      !field.multiValued && ['string', 'number', 'boolean', 'unknown'].includes(field.dataType),
  ),
);
async function detectAccountSchema() {
  await perform(async () => {
    const app = currentApplication();
    if (schemaFile.value && schemaFile.value.size > 5 * 1024 * 1024)
      throw new Error('Choose a file no larger than 5 MiB.');
    const result = await props.request<{ application: Application; sampledAccounts: number }>(
      `applications/${app.id}/detect-schema`,
      { ...(schemaFile.value ? { csv: await schemaFile.value.text() } : {}) },
    );
    selected.value = result.application;
    apps.value = apps.value.map((item) =>
      item.id === result.application.id ? result.application : item,
    );
    provisioningVersion.value = result.application.version;
    // Keep unsaved manual fields when merging the detected schema.
    for (const type of result.application.accountSchema ?? []) {
      let local = accountSchema.value.find((item) => item.accountType === type.accountType);
      if (!local) {
        local = { accountType: type.accountType, attributes: [] };
        accountSchema.value.push(local);
      }
      for (const field of type.attributes)
        if (!local.attributes.some((item) => schemaPath(item.path) === schemaPath(field.path)))
          local.attributes.push(field);
    }
    notice.value = `Schema detected from ${result.sampledAccounts} sampled accounts. No accounts were imported. Save application to include manual changes.`;
  });
}
const apps = ref<Application[]>([]);
const tagPage = computed({
  get: () => directoryQuery.offset.value / 24,
  set: (page) => {
    void directoryQuery.load(page * 24);
  },
});
const applicationTotal = ref(0);
const tagPageApps = computed(() => apps.value);
const selected = ref<Application | null>(null),
  inventory = ref<Inventory | null>(null);
const error = ref(''),
  notice = ref(''),
  editing = ref(false);
const { busy, run: perform } = useMutation('Request failed', error, notice);
const {
  policyDrafts,
  selectedPolicyIndex,
  provisioningDefaultAccountType,
  provisioningPolicy,
  provisioningVersion,
  provisioningOperations,
  syncPolicyTypes,
  loadProvisioning,
  selectPolicy,
  provisioningSourceOptions,
  saveProvisioning,
  retryProvisioning,
  provisioningTargetOptions,
} = useApplicationProvisioning(props.request, selected, identityTypes, notice, perform);
const provisionActions = accountActions;
const typeDefinitions = ref<ApplicationObjectTypes>(objectTypes({}));
const csvAccountTypeColumn = ref('');
const csvEntitlementColumns = ref<{ type: string; column: string; separator: string }[]>([]);
const typeConnection = computed(() =>
  form.value.connectorType === 'scim'
    ? scimConfiguration(scimConfig.value)
    : form.value.connectorType === 'entra'
      ? entraConfiguration(entraConfig.value)
      : form.value.connectorType === 'webservices'
        ? webConfig.value
        : csvProvisioning.value,
);
const settingsTab = ref('general'),
  inventoryTab = ref('data'),
  search = ref('');
const configurationTabs = computed(() =>
  selected.value?.connectorType === 'platform'
    ? ['general']
    : [
        'connection',
        'account schema',
        'operations',
        'general',
        'identity source',
        'correlation',
        'import policy',
      ],
);
const applicationTabs = computed(() =>
  selected.value
    ? [
        ...configurationTabs.value.slice(0, selected.value.connectorType === 'platform' ? 1 : 3),
        'provisioning policies',
        ...configurationTabs.value.slice(selected.value.connectorType === 'platform' ? 1 : 3),
        'data',
        'imports',
      ]
    : configurationTabs.value,
);
const activeApplicationTab = computed(() =>
  editing.value ? settingsTab.value : inventoryTab.value,
);
function chooseApplicationTab(tab: string) {
  editing.value = configurationTabs.value.includes(tab);
  if (editing.value) settingsTab.value = tab;
  else {
    inventoryTab.value = tab;
  }
}
function discardApplicationChanges() {
  if (!selected.value) return backToApplications();
  editForm(selected.value);
  inventoryTab.value = 'data';
}
function connectorLabel(app: Application) {
  return app.connectorType ? connectorManifest(app.connectorType).label : 'Not configured';
}

function identitySourceLabel(app: Application) {
  return app.authoritativeSource
    ? (identityTypes.value.find((type) => type.key === app.authoritativeSource?.identityType)
        ?.displayName ?? app.authoritativeSource.identityType)
    : 'Not an identity source';
}
const filteredApps = computed(() => apps.value);
const directoryQuery = usePagedQuery<Application>({
  limit: 24,
  errorMessage: 'Unable to load applications',
  fetch: async (offset) => ({
    ...(await props.request<{ items: Application[]; total: number }>(
      `applications?offset=${offset}&search=${encodeURIComponent(search.value)}`,
    )),
    offset,
    limit: 24,
  }),
  onPage: (page) => {
    apps.value = page.items;
    applicationTotal.value = page.total;
    tagSelection.value = [];
  },
});
watch(directoryQuery.error, (value) => {
  if (value) error.value = value;
});
watch(search, () => {
  tagSelection.value = [];
  directoryQuery.schedule();
});
const applicationForm = ref<HTMLFormElement>();
function revealInvalid(event: Event) {
  const field = event.target as HTMLElement;
  if (
    applicationForm.value?.querySelector('input:invalid, select:invalid, textarea:invalid') !==
    field
  )
    return;
  field.closest('details')?.setAttribute('open', '');
  settingsTab.value = field.closest<HTMLElement>('[data-section]')?.dataset.section ?? 'general';
}
async function submitApplication() {
  const element = applicationForm.value;
  if (!element) return;
  if (!element.checkValidity()) {
    await nextTick();
    element.reportValidity();
    return;
  }
  await save();
}
const file = ref<File | null>(null);
const form = ref(defaultForm());
const connectionEditor = computed(() => connectorManifest(form.value.connectorType).editor);
function defaultScim(): ScimConfig {
  return {
    baseUrl: '',
    auth: 'bearer',
    usersPath: 'Users',
    groupsPath: 'Groups',
    pageSize: 100,
    aggregateGroups: true,
  };
}
function defaultWeb(): WebServicesConfig {
  return { baseUrl: '', auth: 'bearer', operations: {} };
}
const scimConfig = ref(defaultScim()),
  webConfig = ref(defaultWeb());
const csvProvisioning = ref<WebServicesConfig | undefined>();
const csvWriteback = computed<WebServicesConfig>({
  get: () => csvProvisioning.value ?? { baseUrl: '', auth: 'bearer', operations: {} },
  set: (value) => {
    csvProvisioning.value = value;
  },
});
const entraConfig = computed<EntraConfig>({
  get: () => ({
    directoryId: form.value.directoryId,
    clientId: form.value.clientId,
    userProperties: form.value.userProperties
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    groupProperties: form.value.groupProperties
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    operations: form.value.entraOperations,
  }),
  set: (value) => {
    Object.assign(form.value, {
      directoryId: value.directoryId,
      clientId: value.clientId,
      userProperties: value.userProperties.join(','),
      groupProperties: value.groupProperties.join(','),
      entraOperations: value.operations ?? {},
    });
  },
});
function toggleCsvWriteback(event: Event) {
  const field = event.target as HTMLInputElement;
  if (field.checked) csvProvisioning.value ??= { baseUrl: '', auth: 'bearer', operations: {} };
  else {
    if (selected.value?.connectorType === 'csv' && selected.value.connectorConfig.provisioning) {
      field.checked = true;
      error.value =
        'Create a separate application to remove or change an existing write-back destination.';
      return;
    }
    if (csvProvisioning.value && !window.confirm('Remove the draft write-back configuration?')) {
      field.checked = true;
      return;
    }
    csvProvisioning.value = undefined;
  }
}
function writebackFor(app: Application): WebServicesConfig | undefined {
  if (app.connectorType === 'webservices') return app.connectorConfig;
  if (app.connectorType === 'csv') return app.connectorConfig.provisioning;
  return undefined;
}
function operationStatus(app: Application, action: RemoteAction) {
  if (isSettingsConnectorType(app.connectorType))
    return connectorManifest(app.connectorType).actions.includes(action);
  if (app.connectorType === 'platform') return true;
  if (app.connectorType === 'entra' || app.connectorType === 'scim')
    return app.connectorConfig.operations?.[action]?.enabled ?? true;
  const config = writebackFor(app);
  return config ? operationAvailable(config, action) : false;
}
const provisioningConnectionReady = computed(
  () =>
    !!selected.value &&
    ((isSettingsConnectorType(selected.value.connectorType) &&
      connectorManifest(selected.value.connectorType).actions.includes('create')) ||
      selected.value.connectorType === 'platform' ||
      selected.value.connectorType === 'scim' ||
      selected.value.connectorType === 'entra' ||
      !!writebackFor(selected.value)),
);
function operationState(app: Application, action: RemoteAction) {
  if (isSettingsConnectorType(app.connectorType))
    return connectorManifest(app.connectorType).actions.includes(action)
      ? 'Enabled'
      : 'Unsupported';
  const config =
    app.connectorType === 'scim'
      ? scimConfiguration(app.connectorConfig)
      : app.connectorType === 'entra'
        ? entraConfiguration(app.connectorConfig)
        : writebackFor(app);
  const type = provisioningPolicy.value.accountType;
  const override = objectTypes(app.connectorConfig).accounts.find((t) => t.key === type)
    ?.operations?.[action];
  if (override) return override.enabled ? 'Enabled' : 'Disabled';
  if (type !== 'user')
    return config?.operations[action]?.enabled ? 'Enabled' : 'Needs connection setup';
  if (operationStatus(app, action)) return 'Enabled';
  const operations =
    app.connectorType === 'scim' || app.connectorType === 'entra'
      ? app.connectorConfig.operations
      : writebackFor(app)?.operations;
  return operations?.[action] ? 'Disabled' : 'Needs connection setup';
}
const provisioningActionStates = computed(
  () =>
    Object.fromEntries(
      provisionActions.map((action) => [
        action,
        selected.value ? operationState(selected.value, action) : 'Needs connection setup',
      ]),
    ) as Record<ProvisionAction, string>,
);

function defaultCorrelationRule() {
  return {
    mode: 'attribute' as 'attribute' | 'javascript',
    accountPath: 'attributes/mail',
    identityPath: 'email',
    ignoreCase: false,
    code: 'function transform(account) {\n  return account.attributes.mail ?? null;\n}',
  };
}
const expandedCorrelation = ref(0);
function addCorrelationRule() {
  form.value.correlationRules.push(defaultCorrelationRule());
  expandedCorrelation.value = form.value.correlationRules.length - 1;
}
function moveCorrelationRule(index: number, direction: number) {
  const rules = form.value.correlationRules;
  const [rule] = rules.splice(index, 1);
  rules.splice(index + direction, 0, rule);
  expandedCorrelation.value = index + direction;
}
const settingsConfig = ref<SettingsConfig>(settingsDefaults('workday'));
watch(
  () => form.value.connectorType,
  (type) => {
    if (isSettingsConnectorType(type) && !selected.value) {
      settingsConfig.value = settingsDefaults(type);
      typeDefinitions.value = objectTypes({});
    }
  },
);
function defaultForm() {
  return {
    entraOperations: {} as WebServicesConfig['operations'],
    authoritative: false,
    sourceIdentityType: 'human',
    sourceDisplayName: 'displayName',
    sourceEmail: 'email',
    sourceStatus: '',
    correlationEnabled: false,
    correlationRules: [] as ReturnType<typeof defaultCorrelationRule>[],
    name: '',
    description: '',
    ownerIdentityId: '',
    ownerWorkgroupId: '',
    status: 'active',
    connectorType: 'csv',
    missingAccountAction: 'delete',
    missingAccountThresholdPercent: '' as string | number,
    delimiter: ',',
    idColumn: 'id',
    usernameColumn: 'username',
    statusColumn: '',
    activeValue: 'true',
    groupsColumn: '',
    groupSeparator: '|',
    directoryId: '',
    clientId: '',
    clientSecret: '',
    credentialSource: 'local',
    credentialReference: { provider: '', secret: '' },
    userProperties: 'department,jobTitle,employeeId',
    groupProperties: 'mail,securityEnabled',
  };
}

const reload = () => directoryQuery.load();
function currentApplication() {
  if (!selected.value) throw new Error('Select an application first.');
  return selected.value;
}
async function loadInventory() {
  inventory.value = await props.request<Inventory>(
    `applications/${currentApplication().id}/inventory?summary=true`,
  );
}
async function loadApplication(app: Application) {
  await perform(async () => {
    editForm(app);
    inventoryTab.value = 'data';
    selected.value = app;
    inventory.value = null;
    file.value = null;
    await Promise.all([loadInventory(), loadProvisioning()]);
  });
}
const applicationDraft = useDraft(() =>
  JSON.stringify({
    form: form.value,
    accountSchema: accountSchema.value,
    objectTypes: typeDefinitions.value,
    csvAccountTypeColumn: csvAccountTypeColumn.value,
    csvEntitlementColumns: csvEntitlementColumns.value,
    scim: scimConfig.value,
    web: webConfig.value,
    settings: settingsConfig.value,
    csvProvisioning: csvProvisioning.value,
  }),
);
const { dirty: applicationDirty } = applicationDraft;
function editForm(app?: Application) {
  accountSchema.value = JSON.parse(JSON.stringify(app?.accountSchema ?? []));
  schemaFile.value = null;
  typeDefinitions.value = JSON.parse(JSON.stringify(objectTypes(app?.connectorConfig ?? {})));
  csvAccountTypeColumn.value =
    app?.connectorType === 'csv' ? (app.connectorConfig.accountTypeColumn ?? '') : '';
  csvEntitlementColumns.value =
    app?.connectorType === 'csv'
      ? JSON.parse(
          JSON.stringify(
            app.connectorConfig.entitlementColumns ??
              (app.connectorConfig.groupsColumn
                ? [
                    {
                      type: 'group',
                      column: app.connectorConfig.groupsColumn,
                      separator: app.connectorConfig.groupSeparator ?? '|',
                    },
                  ]
                : []),
          ),
        )
      : [];
  scimConfig.value = defaultScim();
  webConfig.value = defaultWeb();
  csvProvisioning.value =
    app?.connectorType === 'csv' && app.connectorConfig.provisioning
      ? JSON.parse(JSON.stringify(app.connectorConfig.provisioning))
      : undefined;
  if (app?.connectorType === 'scim')
    scimConfig.value = JSON.parse(JSON.stringify(app.connectorConfig));
  if (app?.connectorType === 'webservices') {
    const saved = JSON.parse(JSON.stringify(app.connectorConfig));
    webConfig.value = {
      ...saved,
      operations: saved.operations ?? {},
    };
  }
  settingsTab.value = app?.connectorType === 'platform' ? 'general' : 'connection';
  if (app && isSettingsConnectorType(app.connectorType))
    settingsConfig.value = JSON.parse(JSON.stringify(app.connectorConfig)) as SettingsConfig;
  selected.value = app ?? null;
  inventory.value = null;
  file.value = null;
  form.value = defaultForm();
  editing.value = true;
  error.value = '';
  notice.value = '';
  if (app) {
    Object.assign(
      form.value,
      {
        credentialSource: 'keep',
        name: app.name,
        description: app.description ?? '',
        ownerIdentityId: app.ownerIdentityId ?? '',
        ownerWorkgroupId: app.ownerWorkgroupId ?? '',
        status: app.status,
        connectorType: app.connectorType ?? 'csv',
        missingAccountAction: app.missingAccountAction,
        missingAccountThresholdPercent: app.missingAccountThresholdPercent ?? '',
      },
      app.connectorConfig,
    );
    if (app.authoritativeSource) {
      form.value.authoritative = true;
      form.value.sourceIdentityType = app.authoritativeSource.identityType;
      form.value.sourceDisplayName = pathText(app.authoritativeSource.displayNamePath);
      form.value.sourceEmail = pathText(app.authoritativeSource.emailPath);
      form.value.sourceStatus = app.authoritativeSource.statusPath
        ? pathText(app.authoritativeSource.statusPath)
        : '';
    }
    const correlation = app.correlationConfig ?? { mode: 'disabled' };
    form.value.correlationEnabled = correlation.mode !== 'disabled';
    const rules =
      correlation.mode === 'rules'
        ? correlation.rules
        : correlation.mode === 'disabled'
          ? []
          : [correlation];
    form.value.correlationRules = rules.map((rule) => ({
      ...defaultCorrelationRule(),
      ...rule,
      identityPath: pathText(rule.identityPath),
      accountPath: rule.mode === 'attribute' ? pathText(rule.accountPath) : 'attributes/mail',
    }));
    expandedCorrelation.value = 0;
    if (app.connectorType === 'entra') {
      form.value.entraOperations = app.connectorConfig.operations ?? {};
      form.value.userProperties = app.connectorConfig.userProperties.join(',');
      form.value.groupProperties = app.connectorConfig.groupProperties.join(',');
    }
  }
  applicationDraft.remember();
}
function edit(app?: Application) {
  location.hash = app ? `applications/${app.id}/edit` : 'applications/new';
}
function backToApplications() {
  location.hash = 'applications';
}
async function route() {
  if (!location.hash.startsWith('#applications')) return;
  tagging.value = false;
  selected.value = null;
  inventory.value = null;
  editing.value = false;
  error.value = '';
  notice.value = '';
  file.value = null;
  const [, id, mode] = location.hash.slice(1).split('/');
  if (!id) return;
  if (id === 'new') {
    editForm();
    return;
  }
  tagSelection.value = [];
  let app = apps.value.find((item) => item.id === id);
  if (!app) {
    try {
      const result = await props.request<{ items: Application[] }>(
        `applications?offset=0&id=${encodeURIComponent(id)}`,
      );
      app = result.items[0];
    } catch (e) {
      error.value = String(e);
      return;
    }
  }
  if (!app) {
    error.value = 'Application not found.';
    return;
  }
  await loadApplication(app);
  if (mode === 'edit')
    chooseApplicationTab(app.connectorType === 'platform' ? 'general' : 'connection');
}
function pathText(path: string[]) {
  return path.map((s) => s.replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
}
function parsePath(path: string) {
  return path.split('/').map((s) => s.replaceAll('~1', '/').replaceAll('~0', '~'));
}
async function save() {
  await perform(async () => {
    const creating = !selected.value;
    const savedTab = settingsTab.value;
    const f = form.value;
    const connectorConfig = isSettingsConnectorType(f.connectorType)
      ? settingsConfig.value
      : f.connectorType === 'csv'
        ? {
            ...(csvProvisioning.value ? { provisioning: csvProvisioning.value } : {}),
            delimiter: f.delimiter,
            idColumn: f.idColumn,
            usernameColumn: f.usernameColumn,
            ...(f.statusColumn ? { statusColumn: f.statusColumn, activeValue: f.activeValue } : {}),
          }
        : f.connectorType === 'scim'
          ? scimConfig.value
          : f.connectorType === 'webservices'
            ? webConfig.value
            : entraConfig.value;
    if (f.correlationEnabled && !f.correlationRules.length)
      throw new Error('Add at least one correlation rule.');
    const correlationConfig: CorrelationConfig = f.correlationEnabled
      ? {
          mode: 'rules',
          rules: f.correlationRules.map((rule) =>
            rule.mode === 'attribute'
              ? {
                  mode: 'attribute',
                  accountPath: parsePath(rule.accountPath),
                  identityPath: parsePath(rule.identityPath),
                  ignoreCase: rule.ignoreCase,
                }
              : { mode: 'javascript', identityPath: parsePath(rule.identityPath), code: rule.code },
          ),
        }
      : { mode: 'disabled' };
    const authoritativeSource = f.authoritative
      ? {
          identityType: f.sourceIdentityType,
          displayNamePath: parsePath(f.sourceDisplayName),
          emailPath: parsePath(f.sourceEmail),
          ...(f.sourceStatus ? { statusPath: parsePath(f.sourceStatus) } : {}),
        }
      : null;
    const body = {
      authoritativeSource,
      correlationConfig,
      accountSchema: accountSchema.value.filter((type) =>
        typeDefinitions.value.accounts.some((item) => item.key === type.accountType),
      ),
      name: f.name,
      description: f.description,
      ownerIdentityId: f.ownerIdentityId || null,
      ownerWorkgroupId: f.ownerWorkgroupId || null,
      status: f.status,
      connectorType: f.connectorType,
      connectorConfig:
        f.connectorType === 'platform'
          ? {}
          : {
              ...connectorConfig,
              objectTypes: typeDefinitions.value,
              ...(f.connectorType === 'csv'
                ? {
                    ...(csvAccountTypeColumn.value
                      ? { accountTypeColumn: csvAccountTypeColumn.value }
                      : {}),
                    entitlementColumns: csvEntitlementColumns.value,
                    ...(csvProvisioning.value
                      ? {
                          provisioning: {
                            ...csvProvisioning.value,
                            objectTypes: typeDefinitions.value,
                          },
                        }
                      : {}),
                  }
                : {}),
            },
      missingAccountAction: f.missingAccountAction,
      missingAccountThresholdPercent:
        f.missingAccountThresholdPercent === '' ? null : Number(f.missingAccountThresholdPercent),
      ...((f.connectorType !== 'csv' || !!csvProvisioning.value) &&
      f.credentialSource === 'local' &&
      f.clientSecret
        ? { clientSecret: f.clientSecret }
        : {}),
      ...((f.connectorType !== 'csv' || !!csvProvisioning.value) &&
      f.credentialSource === 'external' &&
      (f.credentialReference.provider || f.credentialReference.secret)
        ? { credentialReference: f.credentialReference }
        : {}),
      ...(selected.value ? { version: selected.value.version } : {}),
    };
    selected.value = await props.request<Application>(
      `applications${selected.value ? '/' + selected.value.id : ''}`,
      body,
      selected.value ? 'PUT' : 'POST',
    );
    editForm(selected.value);
    settingsTab.value = savedTab;
    editing.value = true;
    inventoryTab.value = 'data';
    provisioningVersion.value = selected.value.version;
    history.replaceState(
      null,
      '',
      `${location.pathname}${location.search}#applications/${selected.value.id}`,
    );
    await reload();
    await loadInventory();
    if (creating) await loadProvisioning();
    else syncPolicyTypes();
    notice.value = 'Application configuration saved.';
  });
}
function chooseFile(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0] ?? null;
}
const exportKind = ref<InventoryExportKind>('accounts');
const exportProgress = ref<number | null>(null);
async function downloadInventory() {
  await perform(async () => {
    const app = currentApplication();
    const kind = exportKind.value;
    exportProgress.value = 0;
    try {
      const result = await collectInventoryExport(props.request, app.id, kind, (count) => {
        exportProgress.value = count;
      });
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = result.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notice.value = `Exported ${result.count} ${kind}.`;
    } finally {
      exportProgress.value = null;
    }
  });
}
async function aggregate() {
  await perform(async () => {
    const app = currentApplication();
    let body = {};
    if (app.connectorType === 'csv') {
      if (!file.value) throw new Error('Choose a CSV file.');
      if (file.value.size > 5 * 1024 * 1024) throw new Error('Choose a file no larger than 5 MiB.');
      body = { csv: await file.value.text() };
    }
    try {
      await props.request<{ id: string; status: string }>(`applications/${app.id}/aggregate`, body);
      notice.value = 'Import queued. Track progress and results in Tasks.';
    } finally {
      await reload();
      selected.value = apps.value.find((item) => item.id === app.id) ?? selected.value;
      provisioningVersion.value = selected.value!.version;
      await loadInventory();
    }
  });
}
onMounted(async () => {
  await perform(async () => {
    await reload();
    identityTypes.value = await props.request<
      { key: string; displayName: string; category?: string; statuses?: string[] }[]
    >('identity-configuration/types');
    const attributes = await Promise.all(
      identityTypes.value.map((type) =>
        props.request<{ key: string; displayName: string }[]>(
          `identity-configuration/types/${encodeURIComponent(type.key)}/attributes`,
        ),
      ),
    );
    correlationIdentityAttributes.value = [
      ...new Map(attributes.flat().map((attribute) => [attribute.key, attribute])).values(),
    ].sort((a, b) => a.displayName.localeCompare(b.displayName));
  });
  if (!error.value) await route();
  window.addEventListener('hashchange', route);
});
onUnmounted(() => {
  window.removeEventListener('hashchange', route);
});
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4 applications">
    <HistoryLink v-if="selected" type="applications" :object-id="selected.id" />
    <a v-if="selected || editing" href="#applications">← Back to applications</a>
    <WorkspaceHeading>
      {{ selected?.name ?? (editing ? 'Onboard application' : 'Applications') }}
    </WorkspaceHeading>
    <p v-if="!selected && !editing" class="text-body-secondary mb-4">
      Explore your connected applications, review their configuration, and manage accounts and
      access.
    </p>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <div v-if="!selected && !editing" class="d-flex flex-wrap align-items-center gap-3 my-3">
      <AppButton
        :disabled="busy"
        @click="edit()"
        type="submit"
        variant="primary"
        label="Onboard application"
      />
    </div>
    <p v-if="busy" role="status">Working… Aggregation can take several minutes.</p>
    <template v-if="selected">
      <p v-if="selected.description" class="text-body-secondary">{{ selected.description }}</p>
      <ObjectTags
        :key="selected.id"
        resource="applications"
        :object-ids="[selected.id]"
        :request="request"
        detail
      />
    </template>
    <nav v-if="selected || editing" class="nav nav-tabs my-3" aria-label="Application sections">
      <button
        v-for="tab in applicationTabs"
        :key="tab"
        type="button"
        class="nav-link text-capitalize"
        :class="{ active: activeApplicationTab === tab }"
        :aria-pressed="activeApplicationTab === tab"
        :disabled="busy"
        @click="chooseApplicationTab(tab)"
      >
        {{ tab }}
      </button>
    </nav>
    <p v-if="(selected || editing) && selected?.connectorType !== 'platform'" class="form-text">
      Start with connection settings, define the account schema, then configure operations and
      provisioning policies.
      <a href="#lifecycle">Manage lifecycle account actions</a>.
    </p>
    <div class="d-grid gap-3">
      <section v-if="!selected && !editing" class="w-100" aria-label="Application directory">
        <div
          class="d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3 mb-3"
        >
          <div>
            <h2 class="fs-5 mb-3">
              Application directory
              <span class="badge rounded-pill text-bg-secondary ms-2">{{ applicationTotal }}</span>
            </h2>
            <p>Connections and identity settings at a glance.</p>
          </div>
          <FormField
            label="Search applications"
            v-model="search"
            type="search"
            placeholder="Name, description or connector"
          />
        </div>
        <p v-if="search.trim()" class="small text-body-secondary mb-3" role="status">
          {{ applicationTotal }} matching applications
        </p>
        <div
          v-if="search.trim() && !filteredApps.length && !busy"
          class="card text-center text-body-secondary p-4 p-md-5"
        >
          <h3 class="fs-5 mt-3">No matching applications</h3>
          <p>Try another name, description or connector.</p>
        </div>
        <TagSelection
          v-model:active="tagging"
          v-model="tagSelection"
          :ids="tagPageApps.map((app) => app.id)"
          resource="applications"
          :request="request"
          :disabled="busy"
        />
        <DirectoryPager
          :total="applicationTotal"
          :count="apps.length"
          :offset="tagPage * 24"
          :limit="24"
          :disabled="busy || directoryQuery.busy.value"
          @page="directoryQuery.load"
        />
        <div class="row row-cols-1 row-cols-md-2 row-cols-xxl-3 g-3">
          <div v-for="app in tagPageApps" :key="app.id" class="col">
            <article class="card h-100 p-3 p-md-4 shadow-sm">
              <label v-if="tagging" class="d-flex gap-2 align-items-center mb-3 small"
                ><input
                  v-model="tagSelection"
                  class="form-check-input m-0"
                  type="checkbox"
                  :value="app.id"
                  :disabled="busy"
                  :aria-label="`Select ${app.name}`"
                />Select application</label
              >
              <div class="d-flex flex-wrap align-items-start gap-3">
                <span
                  class="rounded bg-primary-subtle text-primary-emphasis fw-semibold p-2 flex-shrink-0"
                  aria-hidden="true"
                  >{{ app.name.slice(0, 2).toUpperCase() }}</span
                >
                <div class="flex-grow-1 text-break">
                  <h3 class="fs-6 mb-1 mt-0">
                    <a class="link-body-emphasis" :href="`#applications/${app.id}`">{{
                      app.name
                    }}</a>
                  </h3>
                  <span class="small text-body-secondary">{{ connectorLabel(app) }}</span>
                </div>
                <StatusBadge :status="app.status" />
              </div>
              <p class="application-description text-break my-3">
                {{ app.description || 'No description added yet.' }}
              </p>
              <dl class="d-grid gap-2 border-top py-3 mt-auto mb-0 small">
                <div class="d-flex justify-content-between gap-3">
                  <dt class="text-body-secondary fw-normal">Identity source</dt>
                  <dd class="mb-0 text-end text-break">{{ identitySourceLabel(app) }}</dd>
                </div>
                <div class="d-flex justify-content-between gap-3">
                  <dt class="text-body-secondary fw-normal">Account matching</dt>
                  <dd class="mb-0 text-end text-break">
                    {{
                      app.correlationConfig?.mode === 'rules'
                        ? `${app.correlationConfig.rules.length} ordered rules`
                        : app.correlationConfig?.mode === 'attribute'
                          ? 'Attribute matching'
                          : app.correlationConfig?.mode === 'javascript'
                            ? 'Custom script'
                            : 'Disabled'
                    }}
                  </dd>
                </div>
                <div class="d-flex justify-content-between gap-3">
                  <dt class="text-body-secondary fw-normal">Missing accounts</dt>
                  <dd class="mb-0 text-end text-break">
                    {{
                      app.missingAccountAction === 'delete'
                        ? 'Remove accounts'
                        : app.missingAccountAction === 'disable'
                          ? 'Disable accounts'
                          : 'Keep accounts'
                    }}
                  </dd>
                </div>
              </dl>
              <div class="border-top pt-3 small fw-semibold">
                <a
                  class="d-flex justify-content-between gap-3"
                  :href="`#applications/${app.id}`"
                  :aria-label="`View ${app.name}`"
                  >View application <span aria-hidden="true">→</span></a
                >
              </div>
            </article>
          </div>
        </div>
      </section>
      <form
        v-if="editing"
        class="card p-3 p-md-4"
        ref="applicationForm"
        novalidate
        @submit.prevent="submitApplication"
        @invalid.capture="revealInvalid"
      >
        <ApplicationDetailsEditor
          v-show="settingsTab === 'general'"
          v-model="form"
          :request="request"
          :disabled="busy"
          :platform="selected?.connectorType === 'platform'"
        />
        <fieldset
          class="border rounded p-3 my-3"
          v-show="settingsTab === 'connection'"
          data-section="connection"
          :disabled="busy"
        >
          <legend class="float-none w-auto px-2 fs-6 fw-semibold">Connection</legend>
          <FormField
            label="Application type"
            as="select"
            v-model="form.connectorType"
            :disabled="!!selected?.connectorType"
            ><option v-if="selected?.connectorType === 'platform'" value="platform">
              Limosa Identitybox platform
            </option>
            <option
              v-for="definition in selectableConnectorManifests"
              :key="definition.id"
              :value="definition.id"
            >
              {{ definition.label }}
            </option></FormField
          >
        </fieldset>
        <fieldset
          class="border rounded p-3 my-3"
          v-if="connectionEditor === 'csv'"
          v-show="settingsTab === 'connection'"
          data-section="connection"
          :disabled="busy"
        >
          <legend class="float-none w-auto px-2 fs-6 fw-semibold">CSV format</legend>
          <p>
            UTF-8 with a header row. Quoted fields and multiline values are supported. Every row’s
            source attributes are retained.
          </p>
          <FormField label="Delimiter" as="select" v-model="form.delimiter"
            ><option value=",">Comma</option>
            <option value=";">Semicolon</option>
            <option :value="'\t'">Tab</option>
            <option value="|">Pipe</option></FormField
          >
          <label class="form-label d-block my-3"
            >Stable account ID column<datalist id="csv-account-columns">
              <option
                v-for="field in accountAttributeOptions(accountSchema).filter(
                  (field) => field.path[0] === 'attributes' && field.path.length === 2,
                )"
                :key="schemaPath(field.path)"
                :value="field.path[1]"
              >
                {{ field.label }}
              </option></datalist
            ><input
              class="form-control"
              v-model="form.idColumn"
              list="csv-account-columns"
              required /></label
          ><FormField
            label="Username column"
            v-model="form.usernameColumn"
            list="csv-account-columns"
            required
          />
          <details>
            <summary>Optional account status</summary>
            <FormField
              label="Status column (optional)"
              v-model="form.statusColumn"
              list="csv-account-columns"
            /><label class="form-label d-block my-3" v-if="form.statusColumn"
              >Value meaning active<input class="form-control" v-model="form.activeValue" required
            /></label>
            <p class="form-text">
              Configure account fields and entitlement membership columns under Account schema.
              Without a status column, account status remains unknown.
            </p>
          </details>
        </fieldset>
        <fieldset
          class="border rounded p-3 my-3"
          v-if="connectionEditor === 'csv'"
          v-show="settingsTab === 'operations'"
          data-section="operations"
          :disabled="busy"
        >
          <legend class="float-none w-auto px-2 fs-6 fw-semibold">Account operations</legend>
          <label class="form-label d-block my-3"
            ><input
              class="form-check-input flex-shrink-0 me-2"
              type="checkbox"
              :checked="!!csvProvisioning"
              @change="toggleCsvWriteback"
            />
            Enable API write-back for account changes</label
          >
          <p class="form-text">
            CSV uploads import observations. Configure an API connection to create, update, enable,
            disable and delete accounts in the application.
          </p>
          <RemoteConnectorConfig
            :request="props.request"
            :account-schema="accountSchema"
            v-if="csvProvisioning"
            type="webservices"
            writeback
            v-model:object-types="typeDefinitions"
            :existing="selected?.connectorType === 'csv' && !!selected.connectorConfig.provisioning"
            :disabled="busy"
            v-model:web="csvWriteback"
            v-model:secret="form.clientSecret"
            v-model:credential-source="form.credentialSource"
            v-model:credential-reference="form.credentialReference"
          />
        </fieldset>
        <ConnectorSettings
          v-if="connectionEditor === 'settings'"
          v-show="settingsTab === 'connection' || settingsTab === 'operations'"
          v-model="settingsConfig"
          :type="form.connectorType"
          :existing="!!selected?.connectorType"
          :disabled="busy"
          :section="settingsTab"
          v-model:secret="form.clientSecret"
          v-model:credential-source="form.credentialSource"
          v-model:credential-reference="form.credentialReference"
        />
        <RemoteConnectorConfig
          :request="props.request"
          :account-schema="accountSchema"
          v-if="connectionEditor === 'remote'"
          v-show="settingsTab === 'connection' || settingsTab === 'operations'"
          :data-section="settingsTab === 'operations' ? 'operations' : 'connection'"
          :section="settingsTab === 'operations' ? 'operations' : 'connection'"
          @section="
            (value) => {
              settingsTab = value;
            }
          "
          v-model:object-types="typeDefinitions"
          :type="form.connectorType"
          :existing="!!selected?.connectorType"
          :disabled="busy"
          v-model:scim="scimConfig"
          v-model:entra="entraConfig"
          v-model:web="webConfig"
          v-model:secret="form.clientSecret"
          v-model:credential-source="form.credentialSource"
          v-model:credential-reference="form.credentialReference"
        />
        <ApplicationObjectTypesEditor
          :fixed-types="isSettingsConnectorType(form.connectorType)"
          v-show="settingsTab === 'account schema'"
          data-section="account schema"
          v-model="typeDefinitions"
          v-model:account-schema="accountSchema"
          v-model:account-type-column="csvAccountTypeColumn"
          v-model:columns="csvEntitlementColumns"
          :remote="typeConnection"
          :identity-types="identityTypes"
          :request="request"
          :csv="form.connectorType === 'csv'"
          :disabled="busy"
          :existing="selected ? objectTypes(selected.connectorConfig) : undefined"
        >
          <template #schema-detection>
            <details class="border rounded p-3 my-3">
              <summary class="fw-semibold">Detect account attributes</summary>
              <template v-if="selected">
                <p class="form-text">
                  Detection reads the first page of each configured account collection. CSV
                  applications can use a sample file or existing imported accounts.
                </p>
                <label v-if="selected.connectorType === 'csv'" class="form-label d-block my-3"
                  >CSV sample<input
                    type="file"
                    class="form-control"
                    accept=".csv,text/csv"
                    :disabled="busy"
                    @change="schemaFile = ($event.target as HTMLInputElement).files?.[0] ?? null"
                /></label>
                <AppButton
                  :disabled="busy"
                  @click="detectAccountSchema"
                  class="mb-3"
                  variant="outline-primary"
                  label="Detect schema"
                />
                <p class="form-text">
                  Detection uses the saved connection and object types. Save connection changes
                  first.
                </p>
              </template>
              <p v-else class="form-text">Save this application to enable schema detection.</p>
            </details>
          </template>
        </ApplicationObjectTypesEditor>
        <fieldset
          class="border rounded p-3 my-3"
          v-show="settingsTab === 'identity source'"
          data-section="identity source"
          :disabled="busy"
        >
          <legend class="float-none w-auto px-2 fs-6 fw-semibold">
            Authoritative identity source
          </legend>
          <label class="form-label d-block my-3"
            ><input
              v-model="form.authoritative"
              class="form-check-input flex-shrink-0 me-2"
              type="checkbox"
            />
            Create and update identities from this application</label
          >
          <p>
            Enable for an HR source that manages identity records. Imports use the stable account ID
            to create or update an identity and link its account. Other applications can correlate
            to these identities.
          </p>
          <template v-if="form.authoritative">
            <FormField label="Identity type" as="select" v-model="form.sourceIdentityType" required
              ><option v-for="type in identityTypes" :key="type.key" :value="type.key">
                {{ type.displayName }}
              </option></FormField
            >
            <label class="form-label d-block my-3"
              >Display name source attribute<AccountAttributeInput
                class="form-control"
                v-model="form.sourceDisplayName"
                :options="sourceAccountOptions"
                required
                placeholder="displayName"
            /></label>
            <label class="form-label d-block my-3"
              >Email source attribute<AccountAttributeInput
                class="form-control"
                v-model="form.sourceEmail"
                :options="sourceAccountOptions"
                required
                placeholder="email"
            /></label>
            <label class="form-label d-block my-3"
              >Lifecycle status source attribute (optional)<AccountAttributeInput
                class="form-control"
                v-model="form.sourceStatus"
                :options="sourceAccountOptions"
                placeholder="employmentStatus"
              /><small class="d-block text-body-secondary mt-1"
                >Values must match one of this identity type’s configured status keys.</small
              ></label
            >
            <p class="form-text">
              Paths refer to raw account attributes. Use / for nesting, ~1 for a literal slash and
              ~0 for a tilde. Configure custom attribute mappings under Identity configuration →
              Attributes → Sources. Required attributes must be supplied. Missing accounts follow
              the import policy; identities are not automatically deactivated.
            </p>
          </template>
        </fieldset>
        <fieldset
          class="border rounded p-3 my-3"
          v-show="settingsTab === 'correlation'"
          data-section="correlation"
          :disabled="busy"
        >
          <legend class="float-none w-auto px-2 fs-6 fw-semibold">Account correlation</legend>
          <p>
            Rules run in order on each import. Missing values or no match try the next rule. The
            first unique match wins; multiple matches stop and leave the account unlinked. Existing
            links are preserved.
          </p>
          <label class="form-label d-block my-3"
            ><input
              class="form-check-input flex-shrink-0 me-2"
              type="checkbox"
              v-model="form.correlationEnabled"
              @change="
                form.correlationEnabled && !form.correlationRules.length && addCorrelationRule()
              "
            />
            Enable account correlation</label
          >
          <template v-if="form.correlationEnabled">
            <div
              v-for="(rule, index) in form.correlationRules"
              :key="index"
              class="border rounded p-3 my-3"
            >
              <button
                type="button"
                class="btn btn-outline-secondary"
                :aria-expanded="expandedCorrelation === index"
                @click="expandedCorrelation = expandedCorrelation === index ? -1 : index"
              >
                {{ index + 1 }}. {{ rule.mode === 'attribute' ? rule.accountPath : 'JavaScript' }} →
                {{ rule.identityPath }}
              </button>
              <div class="d-flex flex-wrap align-items-center gap-3 my-3">
                <AppButton
                  :disabled="index === 0"
                  @click="moveCorrelationRule(index, -1)"
                  label="Move up"
                />
                <AppButton
                  :disabled="index === form.correlationRules.length - 1"
                  @click="moveCorrelationRule(index, 1)"
                  label="Move down"
                />
                <AppButton
                  @click="
                    form.correlationRules.splice(index, 1);
                    expandedCorrelation = Math.min(index, form.correlationRules.length - 1);
                  "
                  variant="outline-danger"
                  label="Remove"
                />
              </div>
              <div v-if="expandedCorrelation === index">
                <FormField label="Method" as="select" v-model="rule.mode"
                  ><option value="attribute">Attribute matching</option>
                  <option value="javascript">JavaScript function</option></FormField
                >
                <FormField label="Identity attribute" as="select" v-model="rule.identityPath"
                  ><option
                    v-if="
                      !correlationIdentityOptions.some(
                        (option) => option.value === rule.identityPath,
                      )
                    "
                    :value="rule.identityPath"
                  >
                    {{ rule.identityPath }} (saved attribute)
                  </option>
                  <option
                    v-for="option in correlationIdentityOptions"
                    :key="option.value"
                    :value="option.value"
                  >
                    {{ option.label }}
                  </option></FormField
                >
                <template v-if="rule.mode === 'attribute'">
                  <label class="form-label d-block my-3"
                    >Account attribute<AccountAttributeInput
                      class="form-control"
                      v-model="rule.accountPath"
                      :options="
                        correlationAccountOptions.map((field) => ({
                          label: field.label,
                          value: schemaPath(field.path),
                        }))
                      "
                      placeholder="username or attributes/mail"
                  /></label>
                  <label
                    ><input
                      v-model="rule.ignoreCase"
                      class="form-check-input flex-shrink-0 me-2"
                      type="checkbox"
                    />
                    Ignore case</label
                  >
                </template>
                <template v-else>
                  <FormField
                    label="JavaScript function"
                    as="textarea"
                    v-model="rule.code"
                    class="form-control font-monospace"
                    rows="7"
                    spellcheck="false"
                  />
                  <p class="form-text">
                    Define function transform(account). Return a string, number or boolean to match
                    the identity attribute, or null to try the next rule. Script errors fail the
                    import.
                  </p>
                </template>
                <p class="form-text">Matching preserves whitespace and scalar types.</p>
              </div>
            </div>
            <AppButton
              :disabled="form.correlationRules.length >= 20"
              @click="addCorrelationRule"
              variant="primary"
              label="Add fallback rule"
            />
          </template>
        </fieldset>
        <fieldset
          class="border rounded p-3 my-3"
          v-show="settingsTab === 'import policy'"
          data-section="import policy"
          :disabled="busy"
        >
          <legend class="float-none w-auto px-2 fs-6 fw-semibold">Import policy</legend>
          <FormField
            label="When records disappear from a complete import"
            as="select"
            v-model="form.missingAccountAction"
            ><option value="delete">Remove missing accounts (retain history)</option>
            <option value="keep">Keep previous records for review</option>
            <option value="disable">
              Mark missing accounts disabled and entitlements inactive
            </option></FormField
          >
          <FormField
            v-if="form.missingAccountAction !== 'keep'"
            label="Stop import if missing accounts exceed (%)"
            type="number"
            min="0"
            max="100"
            step="1"
            v-model="form.missingAccountThresholdPercent"
            placeholder="No limit"
          />
          <p class="form-text">
            The limit uses the account count before import. Above the limit, the entire import fails
            without changing inventory. Leave blank for no limit; 0 blocks any disappearance.
            Removal retains account history and its former identity correlation. Missing
            entitlements become inactive. Keep leaves missing accounts and their memberships
            unchanged.
          </p>
          <p class="form-text">
            This changes the local inventory only. No changes are made in the external application.
          </p>
        </fieldset>
        <EditorActions
          :busy="busy"
          save-label="Save application"
          @cancel="discardApplicationChanges"
          >{{
            applicationDirty
              ? 'Unsaved changes. Changes across all sections are saved together.'
              : 'All changes saved.'
          }}</EditorActions
        >
      </form>
      <section v-else-if="selected" class="card p-3 p-md-4">
        <section v-if="inventoryTab === 'provisioning policies'" class="provisioning-config">
          <p v-if="selected.connectorType === 'platform'">
            The platform connector manages login accounts from identity email and provisions
            assigned platform permissions. Identity refresh synchronizes the login email on existing
            linked accounts automatically. No credentials or attribute mappings are required.
            <a href="#internal-access">Manage scoped permissions</a>.
          </p>
          <div v-if="selected.connectorType !== 'platform'" class="border-bottom pb-3 mb-4">
            <h3 class="fs-5">Provisioning policies</h3>
            <p class="form-text">
              Configure account mappings and automatic provisioning for this application.
              Applications with multiple account types can configure a policy for each type.
            </p>
            <label
              v-if="objectTypes(selected.connectorConfig).accounts.length > 1"
              class="form-label"
              >Default account type<select
                class="form-select"
                v-model="provisioningDefaultAccountType"
                :disabled="busy"
              >
                <option
                  v-for="type in objectTypes(selected.connectorConfig).accounts"
                  :key="type.key"
                  :value="type.key"
                >
                  {{ type.label }}
                </option>
              </select></label
            >
            <p class="form-text mb-0 mt-2">
              Configure account actions and enable provisioning when ready. Disable a policy to stop
              automatic provisioning and keep its mappings.
            </p>
          </div>
          <ProvisioningPolicyTabs
            v-if="selected.connectorType !== 'platform' && policyDrafts.length > 1"
            :policies="policyDrafts"
            :account-types="objectTypes(selected.connectorConfig).accounts"
            :default-account-type="provisioningDefaultAccountType"
            :model-value="selectedPolicyIndex"
            :disabled="busy"
            @update:model-value="selectPolicy"
          />
          <div
            v-if="selected.connectorType !== 'platform' && policyDrafts.length"
            id="provisioning-policy-panel"
            :role="policyDrafts.length > 1 ? 'tabpanel' : undefined"
            :aria-labelledby="
              policyDrafts.length > 1
                ? `provisioning-policy-tab-${provisioningPolicy.accountType}`
                : undefined
            "
          >
            <ProvisioningPolicyEditor
              :key="selectedPolicyIndex"
              v-model="provisioningPolicy"
              :application-id="selected?.id"
              :request="request"
              :account-types="objectTypes(selected.connectorConfig).accounts"
              :source-options="provisioningSourceOptions"
              :target-options="provisioningTargetOptions"
              :action-states="provisioningActionStates"
              :connection-ready="provisioningConnectionReady"
              :entra="
                selected.connectorType === 'entra' ||
                writebackFor(selected)?.protocol?.type === 'entra'
              "
              :disabled="busy"
              @connection="chooseApplicationTab('operations')"
              @save="saveProvisioning"
            />
          </div>
          <h3 class="fs-5 mt-3">Provisioning operations</h3>
          <p v-if="!provisioningOperations.length">No operations recorded.</p>
          <div class="table-responsive" v-else>
            <table class="table table-sm align-middle">
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Attempts</th>
                  <th>Details</th>
                  <th><span class="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="operation in provisioningOperations" :key="operation.id">
                  <td>{{ operation.action }}</td>
                  <td><ProvisioningOrigin :origin="operation.origin" /></td>
                  <td>
                    <StatusBadge :status="operation.status" /><small class="d-block"
                      >Fulfillment:
                      {{ operation.fulfillment?.replaceAll('_', ' ') || 'unverified' }}</small
                    >
                  </td>
                  <td>{{ operation.attempts }}</td>
                  <td>{{ operation.error || new Date(operation.createdAt).toLocaleString() }}</td>
                  <td>
                    <AppButton
                      v-if="operation.status === 'failed'"
                      :disabled="busy"
                      @click="retryProvisioning(operation.id)"
                      type="submit"
                      label="Retry"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <div v-if="inventoryTab === 'imports'">
          <h3 class="fs-5 mt-3">Import accounts and access</h3>
          <p>Collect the latest source records for review.</p>
          <label class="form-label d-block my-3" v-if="selected.connectorType === 'csv'"
            >Upload account CSV (maximum 5 MiB)<input
              class="form-control"
              type="file"
              accept=".csv,.tsv,text/csv,text/tab-separated-values"
              :disabled="busy"
              @change="chooseFile"
          /></label>
          <AppButton
            :disabled="
              busy ||
              selected.status !== 'active' ||
              !selected.connectorType ||
              (selected.connectorType === 'csv' && !file)
            "
            @click="aggregate"
            type="submit"
            variant="primary"
            :label="
              selected.connectorType === 'csv'
                ? 'Upload and aggregate'
                : 'Aggregate from application'
            "
          />
        </div>
        <template v-if="inventory && inventoryTab !== 'provisioning'"
          ><h3 class="fs-5 mt-3">
            Accounts ({{ inventory.accountCount }}) · Entitlements ({{
              inventory.authorizationCount
            }})
          </h3>
          <div
            v-if="inventoryTab === 'data'"
            class="d-flex flex-wrap align-items-center gap-3 my-3"
          >
            <a class="btn btn-outline-secondary" :href="`#accounts?applicationId=${selected.id}`"
              >View accounts</a
            >
            <a
              class="btn btn-outline-secondary"
              :href="`#entitlements?applicationId=${selected.id}`"
              >View entitlements</a
            >
          </div>
          <section
            v-if="selected.connectorType === 'csv' && ['data', 'imports'].includes(inventoryTab)"
            class="border-top pt-3 mt-3"
          >
            <h3 class="fs-5">Download CSV</h3>
            <p class="text-muted">
              Export all stored records for this application, including custom attributes.
              Memberships describe recorded account access. Each download covers all object types
              and statuses.
            </p>
            <div class="d-flex flex-wrap align-items-end gap-2">
              <FormField
                label="Records"
                label-class="form-label mb-0"
                as="select"
                v-model="exportKind"
                :disabled="busy"
                ><option value="accounts">Accounts</option>
                <option value="entitlements">Entitlements</option>
                <option value="memberships">Account entitlement memberships</option></FormField
              >
              <AppButton
                :disabled="busy"
                @click="downloadInventory"
                type="submit"
                label="Download CSV"
              />
              <span v-if="exportProgress !== null" class="form-text" role="status"
                >Preparing {{ exportProgress }} records…</span
              >
            </div>
          </section>
          <template v-if="inventoryTab === 'imports'"
            ><h3 class="fs-5 mt-3">Aggregation history</h3>
            <p v-if="!inventory.runs.length">No imports yet.</p>
            <div v-for="run in inventory.runs" :key="run.id" class="border-top py-3 small">
              <StatusBadge :status="run.status" /> · {{ new Date(run.created_at).toLocaleString() }}
              <p>
                {{
                  run.error ||
                  `${run.account_count} accounts, ${run.authorization_count} entitlements, ${run.membership_count} memberships`
                }}
              </p>
            </div></template
          >
        </template>
      </section>
      <section v-else-if="!apps.length && !busy && !search.trim()" class="card p-3 p-md-4">
        <h2 class="fs-5 mb-3">Bring your applications into view</h2>
        <p>
          Connect a CSV, Microsoft Entra ID, SCIM, or web services application. Identity mappings
          can be added after you have inspected the imported attributes.
        </p>
      </section>
    </div>
  </section>
</template>
<style scoped>
.application-description {
  white-space: pre-line;
}
</style>
