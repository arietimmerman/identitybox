<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import EditorActions from '../../../shared/components/EditorActions.vue';
import { useDraft } from '../../../shared/composables/use-draft';
import FormField from '../../../shared/components/FormField.vue';
import IdentityTypeEditor from '../components/IdentityTypeEditor.vue';
import AppDialog from '../../../shared/components/AppDialog.vue';
import AttributeMappingCard from '../../../shared/components/AttributeMappingCard.vue';
import AttributeSyncTargets from '../components/AttributeSyncTargets.vue';
import { useMutation } from '../../../shared/composables/use-mutation';
import AccountAttributeInput from '../../../shared/components/AccountAttributeInput.vue';
import ApplicationSelector from '../../../shared/components/ApplicationSelector.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { computed, onMounted, ref, watch } from 'vue';
import {
  type AccountSchema,
  accountAttributeOptions,
  schemaPath,
  parseSchemaPath,
} from '../../../../../api/src/contracts/account-schema';
import AttributeMappingSelection from '../components/AttributeMappingSelection.vue';
import IdentitySelector from '../../../shared/components/IdentitySelector.vue';
import TransformPipeline from '../../../shared/components/TransformPipeline.vue';
import type {
  AttributeMapping,
  RefreshRule,
} from '../../../../../api/src/modules/applications/connectors/config';

const props = defineProps<{
  request: ApiRequest;
}>();
type IdentityType = {
  key: string;
  displayName: string;
  description: string | null;
  statuses: string[];
  category: 'person' | 'workload' | 'device' | 'other';
  requireOwner: boolean;
  version: number;
};
type Definition = {
  id: string;
  key: string;
  displayName: string;
  dataType: string;
  required: boolean;
  multiValued: boolean;
  hidden: boolean;
  section: string | null;
  version: number;
};
function applicationFieldOptions(applicationId?: string) {
  return accountAttributeOptions(
    applications.value.find((app) => app.id === applicationId)?.accountSchema,
  )
    .filter((field) => field.path[0] === 'attributes')
    .map((field) => ({ label: field.label, value: schemaPath(field.path.slice(1)) }));
}
type Application = { id: string; name: string; accountSchema?: AccountSchema };
type Source = Omit<AttributeMapping, 'target' | 'sourcePath'> & {
  applicationId: string;
  path: string;
};
type SourcesResponse = {
  sources: (Omit<AttributeMapping, 'target'> & { applicationId: string })[];
  revision: string;
};
type Account = { id: string; username: string; externalId: string };
type Flow = {
  attribute?: string | null;
  attributes?: string[];
  operation?: string;
  applicationId: string;
  applicationName: string;
  path: string;
  accountType?: string;
  enabled?: boolean;
  applicationActive?: boolean;
  transformed?: boolean;
};
const flows = ref<{ sources: Flow[]; targets: Flow[] }>({ sources: [], targets: [] });
const syncEditor = ref<InstanceType<typeof AttributeSyncTargets>>();
async function loadFlows() {
  flows.value = await props.request(`${base()}/attribute-flows`);
}
function selectEditorStep(step: 'sources' | 'properties' | 'targets') {
  if (editorStep.value === step) return;
  if (editorStep.value === 'targets' && syncEditor.value && !syncEditor.value.canLeave()) return;
  editorStep.value = step;
}
function sourcesFor(key: string) {
  return flows.value.sources.filter((flow) => flow.attribute === key);
}
function targetsFor(key: string) {
  return flows.value.targets.filter((flow) => flow.attributes?.includes(key));
}
const types = ref<IdentityType[]>([]),
  applications = ref<Application[]>([]),
  definitions = ref<Definition[]>([]);
const selectedType = ref('human'),
  activeTab = ref('attributes'),
  editorStep = ref<'sources' | 'properties' | 'targets'>('properties'),
  search = ref('');
const selected = ref<Definition | null>(null),
  creating = ref(false),
  removing = ref(false);
const typeForm = ref({
  key: '',
  displayName: '',
  description: '',
  version: 0,
  category: 'person' as IdentityType['category'],
  requireOwner: false,
});
const statusesText = ref('active, inactive, archived');
const definition = ref(defaultDefinition()),
  sources = ref<Source[]>([]),
  revision = ref('');
const sourceDraft = useDraft(() => JSON.stringify(sources.value), '[]');
const { saved: savedSources, dirty: sourcesDirty } = sourceDraft;
type DraftResult = {
  mapped: Record<string, unknown>;
  steps: { step: number; input: unknown; output: unknown }[];
  durationMs: number;
};
const draftIndex = ref(-1),
  draftAccountId = ref(''),
  draftAccounts = ref<Account[]>([]),
  draftOffset = ref(0),
  draftCount = ref(0),
  draftResult = ref<DraftResult | null>(null);
watch(
  () => JSON.stringify(sources.value),
  () => {
    draftResult.value = null;
  },
);
watch(draftAccountId, () => {
  draftResult.value = null;
});
const activeSource = ref(-1),
  error = ref(''),
  notice = ref('');
const { busy, run: perform } = useMutation('Unable to configure identities', error, notice);
watch(activeSource, () => {
  draftIndex.value = -1;
  draftResult.value = null;
});
const identityId = ref('');
const previewOpen = ref(false);
const refreshRules = ref<RefreshRule[]>([]),
  refreshVersion = ref(0);
const ruleDraft = useDraft(() => JSON.stringify(refreshRules.value), '[]');
const { saved: refreshDraft, dirty: calculationsDirty } = ruleDraft;
const calculationOpen = ref(false);
const attributeCalculations = computed(() =>
  refreshRules.value
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => rule.target === selected.value?.key),
);
const preview = ref<{ value: unknown; applicationId: string } | null>(null);
const filteredDefinitions = computed(() =>
  definitions.value.filter((item) =>
    (item.displayName + ' ' + item.key).toLowerCase().includes(search.value.toLowerCase()),
  ),
);
const propertiesDirty = computed(
  () =>
    !!selected.value &&
    JSON.stringify(definition.value) !== JSON.stringify(properties(selected.value)),
);
const sourceApplications = computed(() =>
  applications.value.filter((app) =>
    sources.value.some((source) => source.applicationId === app.id),
  ),
);
function defaultDefinition() {
  return {
    key: '',
    displayName: '',
    dataType: 'string',
    required: false,
    multiValued: false,
    hidden: false,
    section: '',
  };
}
function properties(item: Definition) {
  return {
    key: item.key,
    displayName: item.displayName,
    dataType: item.dataType,
    required: item.required,
    multiValued: item.multiValued,
    hidden: item.hidden ?? false,
    section: item.section ?? '',
  };
}
function base() {
  return `identity-configuration/types/${encodeURIComponent(selectedType.value)}`;
}
function attributeBase() {
  return `${base()}/attributes/${selected.value!.id}`;
}
function rememberApplication(application: Application) {
  const index = applications.value.findIndex((item) => item.id === application.id);
  if (index < 0) applications.value.push(application);
  else applications.value[index] = application;
}
const applicationLoads = new Map<string, Promise<void>>();
watch(
  () =>
    [
      ...sources.value.map((source) => source.applicationId),
      ...refreshRules.value.map((rule) => rule.applicationId),
    ].filter((id): id is string => !!id),
  (ids) => {
    for (const id of new Set(ids)) {
      if (applications.value.some((app) => app.id === id) || applicationLoads.has(id)) continue;
      const loading = props
        .request<Application>(`applications/${encodeURIComponent(id)}`)
        .then(rememberApplication)
        .catch((failure) => {
          error.value =
            failure instanceof Error ? failure.message : 'Unable to load source application';
        })
        .finally(() => applicationLoads.delete(id));
      applicationLoads.set(id, loading);
    }
  },
);
function applicationName(id: string) {
  return applications.value.find((app) => app.id === id)?.name ?? 'Choose application';
}
function canLeave() {
  if (syncEditor.value && !syncEditor.value.canLeave()) return false;
  return (
    !(sourcesDirty.value || propertiesDirty.value || calculationsDirty.value || creating.value) ||
    window.confirm('Discard your unsaved attribute changes?')
  );
}

function closeEditor() {
  calculationOpen.value = false;
  ruleDraft.restore<RefreshRule[]>((value) => {
    refreshRules.value = value;
  });
  previewOpen.value = false;
  selected.value = null;
  creating.value = false;
  removing.value = false;
  sources.value = [];
  savedSources.value = '[]';
  preview.value = null;
}
function acceptSources(result: SourcesResponse) {
  sources.value = result.sources.map(({ sourcePath, ...source }) => ({
    ...source,
    path: (sourcePath ?? [])
      .map((segment) => segment.replaceAll('~', '~0').replaceAll('/', '~1'))
      .join('/'),
  }));
  sourceDraft.remember();
  revision.value = result.revision;
}
async function loadType() {
  closeEditor();
  const type = types.value.find((item) => item.key === selectedType.value);
  typeForm.value = type
    ? {
        key: type.key,
        displayName: type.displayName,
        description: type.description ?? '',
        version: type.version,
        category: type.category,
        requireOwner: type.requireOwner,
      }
    : {
        key: '',
        displayName: '',
        description: '',
        version: 0,
        category: 'person' as IdentityType['category'],
        requireOwner: false,
      };
  statusesText.value = (type?.statuses ?? ['active', 'inactive', 'archived']).join(', ');
  definitions.value = selectedType.value
    ? await props.request<Definition[]>(`${base()}/attributes`)
    : [];
  if (selectedType.value) {
    await loadFlows();
    const plan = await props.request<{ rules: RefreshRule[]; version: number }>(
      `${base()}/refresh-plan`,
    );
    refreshRules.value = plan.rules;
    refreshVersion.value = plan.version;
    refreshDraft.value = JSON.stringify(plan.rules);
  }
}
async function changeType(key: string) {
  if (!canLeave()) return;
  selectedType.value = key;
  activeTab.value = selectedType.value ? 'attributes' : 'settings';
  await perform(loadType);
}
function createType() {
  if (!canLeave()) return;
  selectedType.value = '';
  activeTab.value = 'settings';
  typeForm.value = {
    key: '',
    displayName: '',
    description: '',
    version: 0,
    category: 'person' as IdentityType['category'],
    requireOwner: false,
  };
  statusesText.value = 'active, inactive, archived';
  closeEditor();
}
function useTemplate(category: IdentityType['category']) {
  const names = { person: 'Person', workload: 'Workload', device: 'Device', other: 'Other' };
  typeForm.value = {
    ...typeForm.value,
    key: category === 'person' ? 'human' : category,
    displayName: names[category],
    category,
    requireOwner: category !== 'person',
  };
}
async function saveType() {
  await perform(async () => {
    const statuses = statusesText.value
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const result = await props.request<IdentityType>(
      selectedType.value ? base() : 'identity-configuration/types',
      { ...typeForm.value, statuses, ...(selectedType.value ? {} : { version: undefined }) },
      selectedType.value ? 'PUT' : 'POST',
    );
    types.value = await props.request<IdentityType[]>('identity-configuration/types');
    selectedType.value = result.key;
    await loadType();
    notice.value = 'Identity type saved.';
  });
}
async function openAttribute(item: Definition) {
  if (!canLeave()) return;
  await perform(async () => {
    closeEditor();
    definition.value = properties(item);
    editorStep.value = 'sources';
    activeSource.value = -1;
    const result = await props.request<SourcesResponse>(`${base()}/attributes/${item.id}/sources`);
    selected.value = item;
    acceptSources(result);
  });
}
function createAttribute() {
  if (!canLeave()) return;
  closeEditor();
  definition.value = defaultDefinition();
  creating.value = true;
  editorStep.value = 'properties';
}
async function saveAttribute() {
  await perform(async () => {
    const item = await props.request<Definition>(
      selected.value ? attributeBase() : `${base()}/attributes`,
      { ...definition.value, ...(selected.value ? { version: selected.value.version } : {}) },
      selected.value ? 'PUT' : 'POST',
    );
    const index = definitions.value.findIndex((value) => value.id === item.id);
    if (index < 0) definitions.value.push(item);
    else definitions.value[index] = item;
    selected.value = item;
    creating.value = false;
    definition.value = properties(item);
    // Property saves advance the attribute version used by source concurrency checks.
    if (revision.value) {
      const previous = JSON.parse(revision.value);
      previous[0] = item.version;
      revision.value = JSON.stringify(previous);
    } else acceptSources(await props.request<SourcesResponse>(`${attributeBase()}/sources`));
    notice.value = 'Attribute saved. Configure its application sources in Sources.';
  });
}
async function removeAttribute() {
  await perform(async () => {
    await props.request(attributeBase(), { version: selected.value!.version }, 'DELETE');
    definitions.value = definitions.value.filter((item) => item.id !== selected.value!.id);
    closeEditor();
    notice.value = 'Attribute, source mappings and stored identity values removed.';
  });
}
function addSource() {
  sources.value.push({ applicationId: '', path: '', missing: 'skip', transforms: [] });
  activeSource.value = sources.value.length - 1;
  preview.value = null;
}
function moveSource(index: number, delta: number) {
  const item = sources.value.splice(index, 1)[0]!;
  sources.value.splice(index + delta, 0, item);
  activeSource.value = index + delta;
}
function sourcePayload(source: Source) {
  const { path, ...rest } = source;
  if (/~(?![01])/.test(path))
    throw new Error('Escape ~ as ~0 and / inside an attribute name as ~1.');
  return {
    ...rest,
    sourcePath: path
      .split('/')
      .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~')),
  };
}
async function loadDraftAccounts() {
  const source = sources.value[draftIndex.value];
  if (!source?.applicationId) throw new Error('Select a source application first.');
  const result = await props.request<{ accounts: Account[]; accountCount: number }>(
    `applications/${source.applicationId}/inventory?offset=${draftOffset.value}`,
  );
  draftAccounts.value = result.accounts;
  draftCount.value = result.accountCount;
}
async function openDraft(index: number) {
  await perform(async () => {
    draftIndex.value = index;
    draftOffset.value = 0;
    draftAccountId.value = '';
    draftResult.value = null;
    draftAccounts.value = [];
    await loadDraftAccounts();
  });
}
async function draftPage(delta: number) {
  await perform(async () => {
    draftOffset.value += delta;
    draftAccountId.value = '';
    draftResult.value = null;
    await loadDraftAccounts();
  });
}
async function testDraft() {
  await perform(async () => {
    draftResult.value = null;
    const source = sources.value[draftIndex.value];
    if (!source || !draftAccountId.value) throw new Error('Select an account to test.');
    draftResult.value = await props.request<DraftResult>(`${attributeBase()}/test`, {
      accountId: draftAccountId.value,
      source: sourcePayload(source),
    });
  });
}
async function saveSources() {
  await perform(async () => {
    const invalid = sources.value.findIndex(
      (source) => !source.applicationId || !source.path.trim(),
    );
    if (invalid >= 0) {
      activeSource.value = invalid;
      throw new Error('Choose an application and source attribute for every source.');
    }
    const payload = sources.value.map(sourcePayload);
    acceptSources(
      await props.request<SourcesResponse>(
        `${attributeBase()}/sources`,
        { sources: payload, revision: revision.value },
        'PUT',
      ),
    );
    activeSource.value = -1;
    preview.value = null;
    await loadFlows();
    notice.value = 'Application sources saved.';
  });
}
function startPreview() {
  if (syncEditor.value && !syncEditor.value.canLeave()) return;
  previewOpen.value = true;
  identityId.value = '';
  preview.value = null;
}
function selectPreview() {
  preview.value = null;
  if (identityId.value) void previewIdentity();
}
async function previewIdentity() {
  await perform(async () => {
    preview.value = await props.request(`${attributeBase()}/preview`, {
      identityId: identityId.value,
    });
  });
}
function addCalculation() {
  if (!selected.value || attributeCalculations.value.length) return;
  refreshRules.value.push({
    target: selected.value.key,
    sourcePath: [selected.value.key],
    applicationId: undefined,
    missing: 'skip',
    transforms: [],
  });
}
async function saveCalculations() {
  await perform(async () => {
    const result = await props.request<{ version: number }>(
      `${base()}/refresh-plan`,
      { rules: refreshRules.value, version: refreshVersion.value },
      'PUT',
    );
    refreshVersion.value = result.version;
    ruleDraft.remember();
    notice.value = 'Attribute calculation saved.';
  });
}
onMounted(() =>
  perform(async () => {
    [types.value, applications.value] = await Promise.all([
      props.request<IdentityType[]>('identity-configuration/types'),
      props
        .request<{ items: Application[] }>('applications?offset=0&limit=25')
        .then((page) => page.items),
    ]);
    await loadType();
  }),
);
</script>

<template>
  <section class="container-fluid px-3 px-lg-4 py-4 identity-configuration">
    <WorkspaceHeading>Identity configuration</WorkspaceHeading>
    <p class="text-body-secondary mb-4">
      Define identity attributes, choose where their values come from, and where they are sent.
    </p>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <p v-if="busy" class="form-text" role="status">Saving or loading configuration…</p>
    <nav class="nav nav-pills gap-2 mb-3" aria-label="Identity types">
      <button
        class="nav-link"
        :class="{ active: selectedType === type.key }"
        v-for="type in types"
        :key="type.key"
        :aria-pressed="selectedType === type.key"
        :disabled="busy"
        @click="changeType(type.key)"
      >
        {{ type.displayName }}
      </button>
      <button
        class="nav-link"
        :class="{ active: !selectedType }"
        aria-label="Create identity type"
        title="Create identity type"
        :aria-pressed="!selectedType"
        :disabled="busy"
        @click="createType"
      >
        ＋
      </button>
    </nav>
    <nav v-if="selectedType" class="nav nav-tabs my-3" aria-label="Identity configuration">
      <button
        class="nav-link text-capitalize"
        :class="{ active: activeTab === tab }"
        v-for="tab in ['attributes', 'settings']"
        :key="tab"
        :aria-pressed="activeTab === tab"
        :disabled="busy"
        @click="(!syncEditor || syncEditor.canLeave()) && (activeTab = tab)"
      >
        {{ tab }}
      </button>
    </nav>
    <form
      v-if="activeTab === 'settings' || !selectedType"
      class="card p-3 p-md-4 mb-3"
      @submit.prevent="saveType"
    >
      <h2 class="fs-5 mb-3">{{ selectedType ? 'Identity type settings' : 'New identity type' }}</h2>
      <IdentityTypeEditor
        v-model="typeForm"
        :disabled="busy"
        :existing="!!selectedType"
        @template="useTemplate"
      />
    </form>
    <div v-if="selectedType && activeTab === 'attributes'" class="row g-4">
      <div :class="selected || creating ? 'col-xl-4' : 'col-12'">
        <section class="card overflow-hidden">
          <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 p-3 p-md-4">
            <div>
              <h2 class="fs-5 mb-3">
                Attributes
                <span class="badge rounded-pill text-bg-secondary ms-2">{{
                  definitions.length
                }}</span>
              </h2>
              <p>Choose an attribute to manage its sources, properties and targets.</p>
            </div>
            <AppButton
              :disabled="busy"
              @click="createAttribute"
              type="submit"
              variant="primary"
              label="＋ Add attribute"
            />
          </div>
          <label class="d-block px-3 pb-3 mb-0"
            ><span class="visually-hidden">Search attributes</span
            ><input
              class="form-control"
              v-model="search"
              type="search"
              placeholder="Search attributes"
          /></label>
          <div
            v-if="!filteredDefinitions.length"
            class="text-center text-body-secondary p-4 p-md-5"
          >
            <h3 class="fs-5">
              {{
                definitions.length ? 'No matching attributes' : 'Start with an identity attribute'
              }}
            </h3>
            <p>
              {{
                definitions.length
                  ? 'Try another name or key.'
                  : 'Add attributes such as department, job title or employee number.'
              }}
            </p>
          </div>
          <div class="list-group list-group-flush">
            <button
              v-for="item in filteredDefinitions"
              :key="item.id"
              class="list-group-item list-group-item-action btn d-flex align-items-center gap-3 p-3 text-start rounded-0 border-top"
              :class="{ active: selected?.id === item.id }"
              :aria-current="selected?.id === item.id ? 'true' : undefined"
              :disabled="busy"
              @click="openAttribute(item)"
            >
              <span
                class="rounded p-2 bg-primary-subtle text-primary-emphasis small flex-shrink-0"
                >{{
                  item.dataType === 'number' ? '#' : item.dataType === 'boolean' ? '✓' : 'Aa'
                }}</span
              >
              <span class="flex-grow-1 text-break"
                ><strong>{{ item.displayName }}</strong
                ><small class="d-block small opacity-75 mt-1">{{ item.key }}</small
                ><small class="d-block mt-1"
                  >{{ sourcesFor(item.key).length }} sources → attribute →
                  {{ targetsFor(item.key).length }} targets</small
                ></span
              >
              <span class="small text-end"
                >{{ item.dataType }}{{ item.multiValued ? ' · list' : ''
                }}<small class="d-block small opacity-75 mt-1"
                  >{{ item.required ? 'Required' : 'Optional' }}{{ item.hidden ? ' · Hidden' : ''
                  }}{{ item.section ? ` · ${item.section}` : '' }}</small
                ></span
              ><span aria-hidden="true">›</span>
            </button>
          </div>
        </section>
      </div>
      <div v-if="selected || creating" class="col-xl-8">
        <section class="card p-3 p-md-4">
          <div class="d-flex align-items-center justify-content-between gap-3">
            <div>
              <div class="small text-uppercase fw-semibold text-body-secondary">
                {{ creating ? 'NEW ATTRIBUTE' : 'IDENTITY ATTRIBUTE' }}
              </div>
              <h2 class="fs-5 mb-3">{{ selected?.displayName || 'Create an attribute' }}</h2>
            </div>
            <AppButton
              :disabled="busy"
              aria-label="Close attribute editor"
              @click="canLeave() && closeEditor()"
              type="submit"
              label="✕"
            />
          </div>
          <nav v-if="selected" class="attribute-flow my-3" aria-label="Attribute configuration">
            <button
              class="flow-step btn text-start"
              :disabled="busy"
              :class="{ active: editorStep === 'sources' }"
              :aria-current="editorStep === 'sources' ? 'step' : undefined"
              @click="selectEditorStep('sources')"
            >
              <span class="small text-body-secondary">1 · Read from applications</span>
              <strong
                >Sources <span class="badge text-bg-secondary">{{ sources.length }}</span></strong
              >
              <span class="small">{{
                sourcesDirty ? 'Unsaved source changes' : 'Populate the identity value'
              }}</span>
            </button>
            <span class="flow-arrow" aria-hidden="true">→</span>
            <button
              class="flow-step btn text-start"
              :disabled="busy"
              :class="{ active: editorStep === 'properties' }"
              :aria-current="editorStep === 'properties' ? 'step' : undefined"
              @click="selectEditorStep('properties')"
            >
              <span class="small text-body-secondary">2 · Identity attribute</span>
              <strong>{{ selected.displayName }}</strong>
              <code>{{ selected.key }}</code>
              <span class="small">Configure properties</span>
            </button>
            <span class="flow-arrow" aria-hidden="true">→</span>
            <button
              class="flow-step btn text-start"
              :disabled="busy"
              :class="{ active: editorStep === 'targets' }"
              :aria-current="editorStep === 'targets' ? 'step' : undefined"
              @click="selectEditorStep('targets')"
            >
              <span class="small text-body-secondary">3 · Write to applications</span>
              <strong
                >Targets
                <span class="badge text-bg-secondary">{{
                  targetsFor(selected.key).length
                }}</span></strong
              >
              <span class="small">Use the identity value in account fields</span>
            </button>
          </nav>
          <AttributeSyncTargets
            v-if="selected && editorStep === 'targets'"
            ref="syncEditor"
            :key="`${selectedType}:${selected.id}`"
            :request="request"
            :identity-type="selectedType"
            :attribute="selected.key"
            :definitions="definitions"
            :targets="
              targetsFor(selected.key).filter((flow) => flow.operation === 'Attribute sync')
            "
            @saved="loadFlows"
          />
          <details
            v-if="
              selected &&
              editorStep === 'targets' &&
              targetsFor(selected.key).some((flow) => flow.operation !== 'Attribute sync')
            "
            class="mt-4"
          >
            <summary>Provisioning mappings</summary>
            <p class="form-text">
              These fields are set by provisioning operations and are configured in the application.
            </p>
            <ul class="list-group mt-3">
              <li
                v-for="(flow, index) in targetsFor(selected.key).filter(
                  (flow) => flow.operation !== 'Attribute sync',
                )"
                :key="index"
                class="list-group-item d-flex flex-wrap align-items-center gap-3"
              >
                <span class="flex-grow-1"
                  ><strong>{{ flow.applicationName }}</strong
                  ><small class="d-block text-body-secondary"
                    >{{ selected.displayName }} → {{ flow.path }} · {{ flow.operation }}</small
                  ></span
                >
                <span
                  class="badge"
                  :class="flow.enabled ? 'text-bg-success' : 'text-bg-secondary'"
                  >{{ flow.enabled ? 'Enabled' : 'Disabled' }}</span
                >
                <a
                  :href="`#applications/${encodeURIComponent(flow.applicationId)}`"
                  class="btn btn-sm btn-outline-secondary"
                  >Open application</a
                >
              </li>
            </ul>
          </details>
          <form v-if="editorStep === 'properties'" @submit.prevent="saveAttribute">
            <fieldset class="border-0 p-0 m-0" :disabled="busy">
              <FormField
                label="Display name"
                v-model="definition.displayName"
                required
                maxlength="120"
                placeholder="Department"
              />
              <FormField
                label="Attribute key"
                v-model="definition.key"
                :disabled="!!selected"
                required
                pattern="[A-Za-z][A-Za-z0-9_]{0,119}"
                maxlength="120"
                placeholder="department"
              />
              <p class="form-text">
                The key is a permanent identifier. The display name can change.
              </p>
              <FormField label="Value type" as="select" v-model="definition.dataType"
                ><option value="string">Text</option>
                <option value="number">Number</option>
                <option value="boolean">True / false</option>
                <option value="object">Object</option></FormField
              >
              <div class="d-flex flex-wrap gap-3 my-3">
                <label class="form-check m-0"
                  ><input
                    v-model="definition.multiValued"
                    class="form-check-input me-2"
                    type="checkbox"
                  />
                  Allow multiple values</label
                ><label class="form-check m-0"
                  ><input
                    v-model="definition.required"
                    class="form-check-input me-2"
                    type="checkbox"
                  />
                  Required</label
                >
              </div>
              <p class="form-text">Changes must remain compatible with existing identity values.</p>
              <FormField
                label="Section"
                v-model="definition.section"
                maxlength="120"
                list="attribute-sections"
                placeholder="General"
              />
              <datalist id="attribute-sections">
                <option
                  v-for="section in [
                    ...new Set(definitions.map((item) => item.section).filter(Boolean)),
                  ]"
                  :key="section!"
                  :value="section!"
                />
              </datalist>
              <div class="d-flex flex-wrap gap-3 my-3">
                <label class="form-label d-block my-3"
                  ><input
                    v-model="definition.hidden"
                    class="form-check-input me-2"
                    type="checkbox"
                  />
                  Hide from identity details</label
                >
              </div>
              <p class="form-text">
                Sections group attributes on the identity profile. Leave blank for General. Hidden
                attributes remain available for mapping and processing.
              </p>
              <EditorActions
                :busy="busy"
                :cancel="false"
                :save-label="creating ? 'Create attribute' : 'Save properties'"
              />
            </fieldset>
          </form>
          <section v-if="editorStep === 'properties' && selected" class="mt-3">
            <button
              type="button"
              class="btn btn-outline-secondary"
              :disabled="busy"
              @click="calculationOpen = true"
            >
              Calculated value<span
                v-if="attributeCalculations.length"
                class="badge text-bg-secondary ms-2"
                >Configured</span
              ><span v-else class="small ms-2">Optional</span>
            </button>
            <p class="form-text">
              Derive this attribute from identity values after source mappings. Run and schedule
              identity refreshes in <a href="#tasks">Tasks</a>.
            </p>
          </section>
          <template v-if="editorStep === 'properties' && selected">
            <div v-if="!removing" class="border-top mt-4 pt-3">
              <AppButton
                :disabled="busy"
                @click="removing = true"
                type="submit"
                variant="outline-danger"
                label="Remove attribute"
              />
            </div>
            <div v-else class="alert alert-danger mt-3" role="alert">
              <h3 class="fs-5">Remove {{ selected.displayName }}?</h3>
              <p>
                This removes its source mappings and stored values from identities of this type.
                Application account data is kept. This cannot be undone.
              </p>
              <div class="d-flex flex-wrap align-items-center gap-2 my-3">
                <AppButton
                  :disabled="busy"
                  @click="removeAttribute"
                  type="submit"
                  variant="danger"
                  label="Remove attribute and values"
                /><AppButton
                  :disabled="busy"
                  @click="removing = false"
                  type="submit"
                  label="Cancel"
                />
              </div>
            </div>
          </template>
          <form v-if="editorStep === 'sources'" @submit.prevent="saveSources">
            <p>
              Choose the application fields that populate
              <strong>{{ selected?.displayName }}</strong
              >.
            </p>
            <AppButton
              :disabled="busy || sourcesDirty || !sources.length"
              @click="startPreview"
              class="mb-3"
              label="Preview identity value"
            />
            <p class="form-text">
              Within each application, sources are tried from top to bottom. The first resolved
              value wins. Applications are applied separately; the latest applied value replaces the
              current value.
            </p>
            <fieldset class="border-0 p-0 m-0" :disabled="busy">
              <div
                v-if="!sources.length"
                class="p-3 text-center bg-body-tertiary border rounded my-3"
              >
                <h3 class="fs-5">No sources yet</h3>
                <p>Add a source to connect this attribute to application data.</p>
              </div>
              <AttributeMappingCard
                v-for="(source, index) in sources"
                :key="index"
                :expanded="activeSource === index"
                :disabled="busy"
                @toggle="activeSource = activeSource === index ? -1 : index"
              >
                <template #summary>
                  <strong>{{ index + 1 }} · {{ applicationName(source.applicationId) }}</strong>
                  <small class="d-block text-body-secondary mt-1">
                    {{ source.path || 'Source account field' }} → {{ selected?.displayName }}
                    <span v-if="source.transforms.length">
                      · {{ source.transforms.length }} transformations</span
                    >
                  </small>
                </template>
                <AttributeMappingSelection
                  :request="request"
                  :application-id="source.applicationId"
                  v-model:path="source.path"
                  attribute-label="Source account field"
                  :options="applicationFieldOptions(source.applicationId)"
                  :disabled="busy"
                  @update:application-id="
                    source.applicationId = $event;
                    source.path = '';
                    source.inputs = [];
                    draftIndex = -1;
                    draftResult = null;
                  "
                  @select="rememberApplication"
                >
                  <template #transformations>
                    <TransformPipeline
                      compact
                      :context="
                        applicationName(source.applicationId) +
                        ' · ' +
                        (source.path || 'Source field') +
                        ' → ' +
                        selected?.displayName
                      "
                      v-model="source.transforms"
                      v-model:inputs="source.inputs"
                      :input-options="
                        accountAttributeOptions(
                          applications.find((app) => app.id === source.applicationId)
                            ?.accountSchema,
                        )
                          .filter((field) => field.path[0] === 'attributes')
                          .map((field) => ({ label: field.label, path: field.path.slice(1) }))
                      "
                      :disabled="busy"
                      :traces="draftIndex === index ? draftResult?.steps : undefined"
                    />
                  </template>
                </AttributeMappingSelection>
                <details>
                  <summary>Advanced options</summary>
                  <p class="form-text">
                    Use / for nested properties. Escape / inside a key as ~1 and ~ as ~0.
                  </p>
                  <FormField label="When the source is missing" as="select" v-model="source.missing"
                    ><option value="skip">Try next source / keep current value</option>
                    <option value="clear">Clear the identity value</option>
                    <option value="error">Stop with an error</option></FormField
                  >
                </details>
                <AppButton
                  :disabled="busy || !source.applicationId"
                  @click="openDraft(index)"
                  label="Test with account"
                />
                <div v-if="draftIndex === index" class="border rounded p-3 bg-body-tertiary my-3">
                  <h3 class="fs-5">Test this source</h3>
                  <p class="form-text">
                    Tests your current draft without saving or changing identity values.
                  </p>
                  <FormField
                    label="Imported account"
                    as="select"
                    v-model="draftAccountId"
                    :disabled="busy"
                    @change="draftResult = null"
                    ><option value="">Select account</option>
                    <option v-for="item in draftAccounts" :key="item.id" :value="item.id">
                      {{ item.username }} ({{ item.externalId }})
                    </option></FormField
                  >
                  <div class="d-flex flex-wrap align-items-center gap-2 my-3">
                    <AppButton
                      :disabled="busy || draftOffset === 0"
                      @click="draftPage(-100)"
                      label="Previous"
                    /><span class="form-text">{{ draftCount }} accounts</span
                    ><AppButton
                      :disabled="busy || draftOffset + 100 >= draftCount"
                      @click="draftPage(100)"
                      label="Next"
                    />
                  </div>
                  <AppButton
                    :disabled="busy || !draftAccountId"
                    @click="testDraft"
                    variant="primary"
                    label="Run test"
                  />
                  <div v-if="draftResult" role="status">
                    <h3 class="fs-5">
                      Result
                      <span class="badge rounded-pill text-bg-secondary ms-2"
                        >{{ draftResult.durationMs }} ms</span
                      >
                    </h3>
                    <pre
                      class="preview-json bg-body-tertiary rounded p-3 small text-break overflow-auto"
                      >{{ JSON.stringify(draftResult.mapped, null, 2) }}</pre
                    >
                    <p class="form-text">
                      Open Configure transformations and select a step to inspect its input and
                      output.
                    </p>
                  </div>
                </div>
                <div class="d-flex flex-wrap align-items-center gap-2 my-3">
                  <AppButton
                    :disabled="index === 0"
                    @click="moveSource(index, -1)"
                    label="Move up"
                  /><AppButton
                    :disabled="index === sources.length - 1"
                    @click="moveSource(index, 1)"
                    label="Move down"
                  /><AppButton
                    @click="
                      sources.splice(index, 1);
                      activeSource = -1;
                    "
                    variant="outline-danger"
                    label="Remove source"
                  />
                </div>
              </AttributeMappingCard>
              <AppButton
                :disabled="sources.length >= 100"
                @click="addSource"
                class="mt-3"
                label="＋ Add application source"
              />
              <p v-if="!applications.length" class="form-text">
                Use the application picker to find a connected application, or onboard one first.
              </p>
              <div
                class="d-flex flex-wrap align-items-center justify-content-end gap-3 border-top pt-3 mt-3"
              >
                <span class="form-text">{{
                  sourcesDirty ? 'Unsaved source changes' : 'All source changes saved'
                }}</span
                ><AppButton
                  :disabled="!sourcesDirty"
                  type="submit"
                  variant="primary"
                  label="Save sources"
                />
              </div>
            </fieldset>
          </form>
          <AppDialog
            :open="calculationOpen"
            :title="`Calculated value · ${selected?.displayName ?? ''}`"
            size="large"
            :busy="busy"
            @close="calculationOpen = false"
          >
            <template v-if="calculationOpen">
              <p>
                Optionally calculate this identity attribute after its source mappings have run.
                Calculations can use current identity attributes, including results from earlier
                calculations.
              </p>
              <p class="form-text">
                These are attribute settings. Run, schedule and monitor identity refreshes in
                <a href="#tasks">Tasks</a>.
              </p>
              <div
                v-for="{ rule, index } in attributeCalculations"
                :key="index"
                class="border rounded overflow-hidden my-3"
              >
                <div class="px-3 pb-3">
                  <fieldset class="my-3">
                    <legend class="form-label fs-6">Input source</legend>
                    <ApplicationSelector
                      :request="request"
                      v-model="rule.applicationId"
                      allow-empty
                      empty-label="Identity attributes"
                      @select="rememberApplication"
                    />
                  </fieldset>
                  <label class="form-label d-block my-3" v-if="rule.applicationId"
                    >Source path<AccountAttributeInput
                      :model-value="schemaPath(rule.sourcePath ?? [])"
                      :options="applicationFieldOptions(rule.applicationId)"
                      placeholder="department"
                      @update:model-value="rule.sourcePath = parseSchemaPath($event)"
                  /></label>
                  <label class="form-label d-block my-3" v-else
                    >Identity attribute input<select class="form-select" v-model="rule.sourcePath">
                      <option :value="undefined">Select with named inputs</option>
                      <option v-for="item in definitions" :key="item.id" :value="[item.key]">
                        {{ item.displayName }} ({{ item.key }})
                      </option>
                    </select></label
                  >
                  <label
                    class="form-label d-block my-3"
                    v-for="(input, index) in rule.inputs || []"
                    v-if="!rule.applicationId"
                    :key="index"
                    >Input {{ input.name }} from identity attribute<select
                      class="form-select"
                      v-model="input.sourcePath"
                    >
                      <option v-for="item in definitions" :key="item.id" :value="[item.key]">
                        {{ item.displayName }} ({{ item.key }})
                      </option>
                    </select></label
                  >
                  <label class="form-label d-block my-3" v-if="!rule.applicationId"
                    >When the identity input is missing<select
                      class="form-select"
                      v-model="rule.missing"
                    >
                      <option value="skip">Keep current value</option>
                      <option value="clear">Clear value</option>
                      <option value="error">Stop with an error</option>
                    </select></label
                  >
                  <TransformPipeline
                    :source-free="!rule.sourcePath"
                    save-hint="Use Save calculation to save these transformations."
                    :context="`${rule.applicationId ? applicationName(rule.applicationId) : 'Identity attributes'} → ${rule.target || 'Choose attribute'}`"
                    v-model="rule.transforms"
                    v-model:inputs="rule.inputs"
                    :input-options="
                      rule.applicationId
                        ? applicationFieldOptions(rule.applicationId).map((field) => ({
                            label: field.label,
                            path: parseSchemaPath(field.value),
                          }))
                        : undefined
                    "
                    :disabled="busy"
                  />
                  <AppButton
                    :disabled="busy"
                    @click="refreshRules.splice(index, 1)"
                    type="submit"
                    variant="outline-danger"
                    label="Remove calculation"
                  />
                </div>
              </div>

              <AppButton
                v-if="!attributeCalculations.length"
                :disabled="busy"
                @click="addCalculation"
                label="Add calculation"
              />
            </template>
            <template #footer>
              <span class="form-text">{{
                calculationsDirty ? 'Unsaved calculation changes' : 'All calculation changes saved'
              }}</span>
              <AppButton :disabled="busy" @click="calculationOpen = false" label="Done" />
              <AppButton
                :disabled="busy || !calculationsDirty"
                @click="saveCalculations"
                variant="primary"
                label="Save calculation"
              />
            </template>
          </AppDialog>
          <AppDialog
            :open="previewOpen"
            :title="`Preview ${selected?.displayName ?? 'identity attribute'}`"
            :busy="busy"
            @close="previewOpen = false"
          >
            <template v-if="previewOpen">
              <p>Select an identity to evaluate this attribute’s configured application source.</p>
              <p v-if="sourcesDirty" class="alert alert-secondary">
                Save source changes before previewing.
              </p>
              <IdentitySelector
                v-model="identityId"
                :request="request"
                :identity-type="selectedType"
                label="Preview identity"
                title="Choose an identity to preview"
                :disabled="busy || sourcesDirty"
                @select="selectPreview"
              />
              <div v-if="preview && !sourcesDirty" class="border rounded p-3 bg-body-tertiary mt-3">
                <h3 class="fs-5">Preview value</h3>
                <pre
                  class="preview-json bg-body-tertiary rounded p-3 small text-break overflow-auto"
                  >{{ JSON.stringify(preview.value, null, 2) }}</pre
                >
              </div>
            </template>
            <template #footer
              ><AppButton
                :disabled="busy"
                @click="previewOpen = false"
                variant="primary"
                label="Done"
            /></template>
          </AppDialog>
        </section>
      </div>
    </div>
  </section>
</template>

<style scoped>
.attribute-flow {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: stretch;
  gap: 0.5rem;
}
.flow-step {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  border: 1px solid var(--bs-border-color);
  padding: 1rem;
  overflow-wrap: anywhere;
}
.flow-step:hover {
  background: var(--bs-tertiary-bg);
  border-color: var(--bs-primary);
}
.flow-step.active {
  background: var(--bs-primary-bg-subtle);
  border-color: var(--bs-primary);
}
.flow-arrow {
  align-self: center;
  color: var(--bs-secondary-color);
}
@media (max-width: 767px) {
  .attribute-flow {
    grid-template-columns: minmax(0, 1fr);
  }
  .flow-arrow {
    justify-self: center;
    transform: rotate(90deg);
  }
}

.preview-json {
  white-space: pre-wrap;
  max-height: 16rem;
}
</style>
