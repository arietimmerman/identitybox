<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import { useMutation } from '../../../shared/composables/use-mutation';
import { usePagedQuery } from '../../../shared/composables/use-paged-query';
import type { ApiRequest } from '../../../shared/api/api-client';

import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  lifecyclePolicies,
  emptyPolicyConfiguration,
  defaultAccountType,
  type PolicyConfiguration,
} from '../../../../../api/src/contracts/provisioning-policies';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import { objectTypes } from '../../../../../api/src/contracts/application-object-types';
import type {
  LifecyclePolicy,
  LifecycleRule,
} from '../../../../../api/src/modules/provisioning/provisioning.policy';
const props = defineProps<{
  request: ApiRequest;
}>();
type IdentityType = {
  key: string;
  displayName: string;
  description?: string;
  statuses: string[];
  version: number;
};
type Application = {
  id: string;
  name: string;
  connectorType: string;
  connectorConfig: Record<string, unknown>;
};
const types = ref<IdentityType[]>([]);
const search = ref('');
const selected = ref<Application | null>(null);
const policies = ref<LifecyclePolicy[]>([]);
const provisioningConfig = ref<PolicyConfiguration>(emptyPolicyConfiguration());
const selectedPair = ref(0);
const applicationDefault = ref('user');
const policy = ref<LifecyclePolicy>({
    identityType: '',
    accountType: 'user',
    enabled: false,
    rules: [],
  }),
  version = ref(0);
const rules = ref<LifecycleRule[]>([]);
const error = ref(''),
  notice = ref(''),
  dirty = ref(false);
const { busy, run: perform } = useMutation('Operation failed', error, notice);
const tab = ref<'actions' | 'statuses'>('actions');
const statusType = ref(''),
  statusKeys = ref('');
const identityType = computed(() =>
  types.value.find((type) => type.key === policy.value.identityType),
);
const accountTypes = computed(() =>
  selected.value ? objectTypes(selected.value.connectorConfig).accounts : [],
);

const applicationQuery = usePagedQuery<Application>({
  limit: 24,
  errorMessage: 'Unable to load applications',
  fetch: (offset) =>
    props.request(`applications?offset=${offset}&search=${encodeURIComponent(search.value)}`),
});
const { items: applications, total, offset } = applicationQuery;
watch(applicationQuery.error, (value) => {
  error.value = value;
});
const loadApplications = () => applicationQuery.load(offset.value);
watch(search, () => applicationQuery.schedule());
const page = applicationQuery.load;
function canLeave() {
  return !dirty.value || window.confirm('Discard unsaved lifecycle changes?');
}
async function selectApplication(app: Application) {
  if (!canLeave()) return;
  await perform(async () => {
    const result = await props.request<{ policy: PolicyConfiguration; version: number }>(
      `applications/${app.id}/provisioning/policy`,
    );
    applicationDefault.value = defaultAccountType(result.policy);
    provisioningConfig.value = result.policy;
    policies.value = JSON.parse(JSON.stringify(lifecyclePolicies(result.policy)));
    if (!policies.value.length)
      policies.value = [
        { identityType: '', accountType: applicationDefault.value, enabled: false, rules: [] },
      ];
    selectedPair.value = 0;
    policy.value = policies.value[0]!;
    version.value = result.version;
    selected.value = app;
    rules.value = JSON.parse(JSON.stringify(policy.value.rules ?? []));
  });
}
function choosePair() {
  policy.value.rules = rules.value;
  policy.value = policies.value[selectedPair.value]!;
  rules.value = JSON.parse(JSON.stringify(policy.value.rules));
}
function addScope() {
  policy.value.rules = rules.value;
  const pair = types.value
    .flatMap((type) => accountTypes.value.map((account) => ({ type, account })))
    .find(
      ({ type, account }) =>
        !policies.value.some((p) => p.identityType === type.key && p.accountType === account.key),
    );
  if (!pair) return;
  const { type, account } = pair;
  policies.value.push({
    identityType: type.key,
    accountType: account.key,
    enabled: true,
    rules: [],
  });
  selectedPair.value = policies.value.length - 1;
  choosePair();
  dirty.value = true;
}
function addRule() {
  rules.value.push({
    toStatus: identityType.value?.statuses.find((status) => status !== 'active') ?? 'active',
    action: 'disable',
  });
  dirty.value = true;
}
async function save() {
  await perform(async () => {
    policy.value.rules = rules.value;
    const result = await props.request<{ policy: PolicyConfiguration; version: number }>(
      `applications/${selected.value!.id}/provisioning/policy`,
      {
        version: version.value,
        policy: {
          ...provisioningConfig.value,
          lifecyclePolicies: policies.value,
          defaultAccountType: applicationDefault.value,
        },
      },
      'PUT',
    );
    provisioningConfig.value = result.policy;
    policies.value = result.policy.lifecyclePolicies ?? [];
    policy.value = policies.value[selectedPair.value]!;
    version.value = result.version;
    dirty.value = false;
    notice.value = 'Lifecycle rules saved. They apply to future status changes.';
  });
}
function chooseStatusType() {
  statusKeys.value =
    types.value.find((type) => type.key === statusType.value)?.statuses.join(', ') ?? '';
}
async function saveStatuses() {
  await perform(async () => {
    const type = types.value.find((type) => type.key === statusType.value)!;
    const saved = await props.request<IdentityType>(
      `identity-configuration/types/${encodeURIComponent(type.key)}`,
      {
        key: type.key,
        displayName: type.displayName,
        description: type.description ?? '',
        version: type.version,
        statuses: statusKeys.value
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
      },
      'PUT',
    );
    types.value = types.value.map((item) => (item.key === saved.key ? saved : item));
    notice.value = 'Lifecycle statuses saved.';
  });
}
function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value) {
    event.preventDefault();
    event.returnValue = '';
  }
}
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload);
  void perform(async () => {
    types.value = await props.request<IdentityType[]>('identity-configuration/types');
    statusType.value = types.value[0]?.key ?? '';
    chooseStatusType();
    await loadApplications();
  });
});
onUnmounted(() => {
  applicationQuery.cancel();
  applicationQuery.cancel();
  window.removeEventListener('beforeunload', beforeUnload);
});
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4">
    <WorkspaceHeading>Lifecycle</WorkspaceHeading>
    <p class="text-body-secondary">
      Choose how identity status changes affect linked accounts across applications.
    </p>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <nav class="nav nav-tabs mb-4" aria-label="Lifecycle configuration">
      <button
        v-for="item in [
          { key: 'actions', label: 'Account actions' },
          { key: 'statuses', label: 'Identity statuses' },
        ] as const"
        :key="item.key"
        class="nav-link"
        :class="{ active: tab === item.key }"
        :aria-pressed="tab === item.key"
        @click="tab = item.key"
      >
        {{ item.label }}
      </button>
    </nav>
    <form v-if="tab === 'statuses'" class="card p-4" @submit.prevent="saveStatuses">
      <h2 class="fs-5">Identity lifecycle statuses</h2>
      <FormField
        label="Identity type"
        label-class="form-label"
        as="select"
        v-model="statusType"
        :disabled="busy"
        @change="chooseStatusType"
        ><option v-for="type in types" :key="type.key" :value="type.key">
          {{ type.displayName }}
        </option></FormField
      >
      <FormField
        label="Status keys"
        label-class="form-label"
        v-model="statusKeys"
        required
        :disabled="busy"
      />
      <p class="form-text">
        Comma separated lowercase keys. Keep active as the enabled state. Update account action
        rules when adding statuses.
      </p>
      <div>
        <AppButton
          :disabled="busy || !statusType"
          type="submit"
          variant="primary"
          label="Save statuses"
        />
      </div>
    </form>
    <template v-else>
      <template v-if="!selected">
        <FormField
          label="Find an application"
          label-class="form-label d-block"
          v-model="search"
          type="search"
          placeholder="Search applications"
        />
        <div class="card">
          <div
            v-for="app in applications"
            :key="app.id"
            class="d-flex align-items-center justify-content-between gap-3 p-3 border-bottom"
          >
            <span>{{ app.name }}</span>
            <span v-if="app.connectorType === 'platform'" class="text-body-secondary small"
              >Managed automatically</span
            >
            <button
              v-else
              class="btn btn-outline-primary btn-sm"
              :disabled="busy"
              @click="selectApplication(app)"
            >
              Configure account actions<span class="visually-hidden"> for {{ app.name }}</span>
            </button>
          </div>
          <p v-if="!applications.length" class="p-3 mb-0">No matching applications.</p>
          <DirectoryPager
            :offset="offset"
            :total="total"
            :count="applications.length"
            :limit="24"
            :disabled="busy"
            @page="page"
          />
        </div>
      </template>
      <form v-else class="card p-3 p-md-4" @submit.prevent="save" @change="dirty = true">
        <div class="d-flex justify-content-between align-items-center gap-3 mb-3">
          <h2 class="fs-5 mb-0">{{ selected.name }}</h2>
          <AppButton
            :disabled="busy"
            @click="
              () => {
                if (canLeave()) {
                  selected = null;
                  dirty = false;
                }
              }
            "
            class="btn-sm"
            label="Back to applications"
          />
        </div>
        <p class="form-text">
          Only explicit enabled rules run. Empty rules leave accounts unchanged.
        </p>
        <label v-if="policies.length > 1" class="form-label"
          >Lifecycle scope<select
            class="form-select"
            v-model="selectedPair"
            :disabled="busy"
            @change="choosePair"
          >
            <option v-for="(pair, index) in policies" :key="index" :value="index">
              {{
                types.find((type) => type.key === pair.identityType)?.displayName ??
                pair.identityType
              }}
              →
              {{
                accountTypes.find((type) => type.key === pair.accountType)?.label ??
                pair.accountType
              }}
            </option>
          </select></label
        >
        <AppButton
          :disabled="busy"
          @click="addScope"
          class="mb-3"
          variant="outline-primary"
          label="Add lifecycle scope"
        />
        <label class="form-check mb-3"
          ><input
            type="checkbox"
            class="form-check-input"
            v-model="policy.enabled"
            :disabled="busy"
          />
          Enable lifecycle rules</label
        >
        <FormField
          label="Identity type"
          label-class="form-label"
          as="select"
          v-model="policy.identityType"
          :disabled="busy"
          required
          ><option disabled value="">Choose an identity type</option>
          <option v-for="type in types" :key="type.key" :value="type.key">
            {{ type.displayName }}
          </option></FormField
        >
        <FormField
          label="Account type"
          label-class="form-label"
          as="select"
          v-model="policy.accountType"
          required
          ><option v-for="type in accountTypes" :key="type.key" :value="type.key">
            {{ type.label }}
          </option></FormField
        >
        <p class="form-text">
          Rules apply to every linked account of the selected type. No matching rule means no
          account action. Connector operations and field mappings are configured in the application.
        </p>
        <fieldset :disabled="busy || !identityType">
          <div v-for="(rule, index) in rules" :key="index" class="border rounded p-3 mb-3">
            <div class="row g-3">
              <FormField
                label="From status"
                label-class="col-md-3 form-label"
                as="select"
                v-model="rule.fromStatus"
                ><option :value="undefined">Any status</option>
                <option v-for="status in identityType?.statuses" :key="status" :value="status">
                  {{ status }}
                </option></FormField
              >
              <FormField
                label="To status"
                label-class="col-md-3 form-label"
                as="select"
                v-model="rule.toStatus"
                required
                ><option v-for="status in identityType?.statuses" :key="status" :value="status">
                  {{ status }}
                </option></FormField
              >
              <FormField
                label="Action"
                label-class="col-md-3 form-label"
                as="select"
                v-model="rule.action"
                ><option value="enable">Enable accounts</option>
                <option value="disable">Disable accounts</option>
                <option value="delete">Delete accounts</option></FormField
              >
            </div>
            <p v-if="rule.action === 'delete'" class="form-text">
              Deletes matching accounts in the connected application when this transition occurs.
            </p>
            <AppButton
              @click="
                rules.splice(index, 1);
                dirty = true;
              "
              class="btn-sm"
              variant="outline-danger"
              label="Remove rule"
            />
          </div>
          <p v-if="!rules.length" class="text-body-secondary">No account actions configured.</p>
          <AppButton @click="addRule" variant="outline-primary" label="Add account action" />
        </fieldset>
        <div class="border-top pt-3 mt-4">
          <AppButton
            :disabled="busy || !identityType"
            type="submit"
            variant="primary"
            label="Save lifecycle rules"
          />
        </div>
      </form>
    </template>
  </section>
</template>
