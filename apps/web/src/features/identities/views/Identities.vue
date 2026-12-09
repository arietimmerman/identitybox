<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import ObjectHistory from '../../../shared/components/ObjectHistory.vue';
import { callOperation } from '../../../../../api/src/contracts/operation';
import type { ApiRequest } from '../../../shared/api/api-client';

import IdentitySelector from '../../../shared/components/IdentitySelector.vue';
import OwnerSelector from '../../../shared/components/OwnerSelector.vue';
import ObjectTags from '../../../shared/components/ObjectTags.vue';
import TagSelection from '../../../shared/components/TagSelection.vue';
import IdentityFilterEditor from '../../../shared/components/IdentityFilterEditor.vue';
import { empty, type Filter } from '../../../shared/query-model';
import IdentityAccess from '../components/IdentityAccess.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import ProvisioningOrigin from '../../../shared/components/ProvisioningOrigin.vue';
import type { RecordedProvisioningOrigin } from '../../../../../api/src/modules/provisioning/provisioning-origin';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { groupIdentityAttributes, type AttributeDefinition } from '../identity-presentation';
type Identity = {
  id: string;
  displayName: string;
  version: number;
  managerId: string | null;
  ownerIdentityId: string | null;
  ownerWorkgroupId: string | null;
  email: string | null;
  kind: string;
  status: string;
  source: string | null;
  attributes: Record<string, unknown>;
  [key: string]: unknown;
};
type Account = {
  id: string;
  username: string;
  applicationId: string;
  status: string;
  kind: string;
  externalId: string;
  attributes: Record<string, unknown>;
};
type Authorization = {
  id: string;
  name: string;
  kind: string;
  status: string;
  privileged: boolean;
  description: string | null;
  attributes: Record<string, unknown>;
};
type ProvisioningOperation = {
  inherited?: boolean;
  origin?: RecordedProvisioningOrigin;
  fulfillment: string;
  verifiedAt: string | null;
  id: string;
  applicationId: string;
  action: string;
  status: string;
  attempts: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};
type Detail = {
  identityType?: { category: string; requireOwner: boolean };
  provisioningOperations: ProvisioningOperation[];
  identity: Identity;
  accounts: Account[];
  grants: {
    id: string;
    accountId: string;
    authorizationId: string;
    applicationId: string;
    source: string;
    observedAt: string;
  }[];
  authorizations: Authorization[];
  applications: { id: string; name: string }[];
  definitions: AttributeDefinition[];
  manager: { id: string; displayName: string } | null;
};
const tagSelection = ref<string[]>([]);
const tagging = ref(false);
const props = defineProps<{
  request: ApiRequest;
}>();
const options = ref<{
  types: { key: string; displayName: string; category?: string; statuses?: string[] }[];
  sources: string[];
  applications: { id: string; name: string }[];
}>({ types: [], sources: [], applications: [] });
const defaults = () => ({
  search: '',
  category: '',
  ownership: '',
  ownerIdentityId: '',
  ownerWorkgroupId: '',
  kind: '',
  status: '',
  source: '',
  applicationId: '',
  hasAccounts: '',
  sort: 'displayName',
  direction: 'ASC',
});
const filters = ref(defaults());
const advancedFilter = ref<Filter>(empty());
const statusOptions = computed(() => {
  const types = options.value.types.filter(
    (type) => !filters.value.kind || type.key === filters.value.kind,
  );
  return [
    ...new Set(
      types.length
        ? types.flatMap((type) => type.statuses ?? ['active', 'inactive', 'archived'])
        : ['active', 'inactive', 'archived'],
    ),
  ];
});
const items = ref<Identity[]>([]),
  total = ref(0),
  offset = ref(0),
  limit = ref(25);
const detail = ref<Detail | null>(null),
  selected = ref(''),
  busy = ref(false),
  error = ref('');
watch(selected, () => {
  tagging.value = false;
  tagSelection.value = [];
});
const refreshing = ref(false),
  refreshError = ref(''),
  notice = ref('');
let generation = 0;
async function refreshIdentity() {
  if (!selected.value || refreshing.value) return;
  const id = selected.value;
  refreshing.value = true;
  refreshError.value = '';
  notice.value = '';
  try {
    await props.request(`identities/${encodeURIComponent(id)}/refresh`, {}, 'POST');
    if (selected.value === id) {
      await load();
      notice.value =
        'Identity refreshed. Provisioning reconciliation has been queued for enabled applications.';
    }
  } catch (e) {
    if (selected.value === id)
      refreshError.value = e instanceof Error ? e.message : 'Unable to refresh identity';
  } finally {
    refreshing.value = false;
  }
}
const isHuman = computed(
  () =>
    (detail.value?.identityType?.category ??
      options.value.types.find((t) => t.key === detail.value?.identity.kind)?.category) ===
    'person',
);
const managerId = ref('');
const ownerIdentityId = ref(''),
  ownerWorkgroupId = ref('');
watch(detail, (value) => {
  managerId.value = value?.identity.managerId ?? '';
  if (value?.identityType?.category === 'person' && detailTab.value === 'ownership')
    selectDetailTab('profile');
  ownerIdentityId.value = value?.identity.ownerIdentityId ?? '';
  ownerWorkgroupId.value = value?.identity.ownerWorkgroupId ?? '';
});
async function saveOwner() {
  if (!detail.value) return;
  busy.value = true;
  error.value = '';
  try {
    const { identityOperations } = await import('../../../../../api/src/contracts/identities');
    await callOperation(props.request, identityOperations.update, {
      params: { id: detail.value.identity.id },
      query: {},
      body: {
        displayName: detail.value.identity.displayName,
        ...(isHuman.value
          ? { managerId: managerId.value || null }
          : {
              ownerIdentityId: ownerIdentityId.value || null,
              ownerWorkgroupId: ownerWorkgroupId.value || null,
            }),
        version: detail.value.identity.version,
      },
    });
    await load();
    notice.value = isHuman.value ? 'Manager saved.' : 'Accountable owner saved.';
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to save owner';
  } finally {
    busy.value = false;
  }
}
const detailTab = ref('profile');
const detailTabs = computed(() => [
  { key: 'profile', label: 'Profile' },
  ...(!isHuman.value ? [{ key: 'ownership', label: 'Ownership' }] : []),
  { key: 'access', label: 'Roles & access' },
  { key: 'provisioning', label: 'Provisioning' },
  { key: 'history', label: 'History' },
]);
const sections = computed(() =>
  groupIdentityAttributes(detail.value?.identity.attributes ?? {}, detail.value?.definitions ?? []),
);
const recordFields = computed(() =>
  Object.entries(detail.value?.identity ?? {}).filter(
    ([key]) =>
      !['attributes', 'displayName', 'email', 'kind', 'status', 'source', 'managerId'].includes(
        key,
      ),
  ),
);
function value(value: unknown): string {
  return value === null || value === undefined
    ? '—'
    : typeof value === 'object'
      ? JSON.stringify(value, null, 2)
      : String(value);
}
function label(key: string) {
  return key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}
function application(id: string) {
  return detail.value?.applications.find((a) => a.id === id)?.name ?? id;
}
function open(id = '') {
  location.hash = id ? `identities/${id}` : 'identities';
}
async function load() {
  const current = ++generation;
  busy.value = true;
  error.value = '';
  try {
    if (selected.value) {
      const result = await props.request<Detail>(
        `identities/${encodeURIComponent(selected.value)}`,
      );
      if (current === generation) detail.value = result;
    } else {
      const query = new URLSearchParams({
        offset: String(offset.value),
        limit: String(limit.value),
      });
      for (const [key, val] of Object.entries(filters.value)) if (val) query.set(key, val);
      query.set('filter', JSON.stringify(advancedFilter.value));
      const result = await props.request<{ items: Identity[]; total: number }>(
        `identities?${query}`,
      );
      if (current === generation) {
        items.value = result.items;
        total.value = result.total;
      }
    }
  } catch (e) {
    if (current === generation)
      error.value = e instanceof Error ? e.message : 'Unable to load identities';
  } finally {
    if (current === generation) busy.value = false;
  }
}
function selectDetailTab(tab: string) {
  detailTab.value = tab;
  const [path, rawQuery] = location.hash.split('?');
  const query = new URLSearchParams(rawQuery ?? '');
  if (tab === 'profile') query.delete('tab');
  else query.set('tab', tab);
  history.replaceState(null, '', `${location.pathname}${path}${query.size ? '?' + query : ''}`);
}
function route() {
  const requestedTab = new URLSearchParams(location.hash.split('?')[1] ?? '').get('tab');
  detailTab.value = detailTabs.value.some((tab) => tab.key === requestedTab)
    ? requestedTab!
    : 'profile';
  refreshError.value = '';
  notice.value = '';
  const [path, query] = location.hash.split('?');
  selected.value = path!.startsWith('#identities/') ? path!.slice(12) : '';
  if (query) {
    const params = new URLSearchParams(query);
    for (const key of Object.keys(defaults()) as (keyof ReturnType<typeof defaults>)[])
      filters.value[key] = params.get(key) ?? defaults()[key];
    offset.value = 0;
  }
  detail.value = null;
  void load();
}
function search() {
  offset.value = 0;
  void load();
}
function changeType() {
  if (!statusOptions.value.includes(filters.value.status)) filters.value.status = '';
  offset.value = 0;
  void load();
}
function reset() {
  filters.value = defaults();
  advancedFilter.value = empty();
  search();
}
function page(delta: number) {
  offset.value += delta * limit.value;
  void load();
}
onMounted(async () => {
  window.addEventListener('hashchange', route);
  route();
  try {
    options.value = await props.request('identities/options');
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to load filters';
  }
});
onUnmounted(() => {
  generation++;
  window.removeEventListener('hashchange', route);
});
</script>

<template>
  <section class="container-fluid px-3 px-lg-4 py-4 identities-page">
    <template v-if="!selected">
      <WorkspaceHeading>Identities</WorkspaceHeading>
      <p class="text-body-secondary mb-4">
        Find identities and explore their accounts and observed access.
      </p>
      <FormField
        label="Identity type"
        label-class="form-label d-block mb-3"
        as="select"
        v-model="filters.kind"
        :disabled="busy"
        @change="changeType"
        ><option value="">All types</option>
        <option v-for="type in options.types" :key="type.key" :value="type.key">
          {{ type.displayName }}
        </option></FormField
      >
      <form class="card p-3 mb-3" @submit.prevent="search">
        <div class="row g-3">
          <FormField
            label="Search"
            label-class="col-lg-8 form-label mb-0"
            v-model="filters.search"
            type="search"
            maxlength="200"
            placeholder="Name, email, external ID or attribute value"
          />
          <FormField
            label="Status"
            label-class="col-lg-4 form-label mb-0"
            as="select"
            v-model="filters.status"
            ><option value="">All statuses</option>
            <option v-for="status in statusOptions" :key="status" :value="status">
              {{ status }}
            </option></FormField
          >
          <details class="col-12">
            <summary class="fw-semibold">
              More filters
              <span
                v-if="
                  !('children' in advancedFilter) ||
                  advancedFilter.children.length ||
                  filters.source ||
                  filters.applicationId ||
                  filters.hasAccounts ||
                  filters.sort !== 'displayName' ||
                  filters.direction !== 'ASC'
                "
                class="badge text-bg-secondary ms-2"
                >Active settings</span
              >
            </summary>
            <div class="row g-3 mt-1">
              <FormField
                label="Category"
                label-class="col-md-6 col-xl-3 form-label mb-0"
                as="select"
                v-model="filters.category"
                ><option value="">All categories</option>
                <option value="person">People</option>
                <option value="workload">Workloads</option>
                <option value="device">Devices</option>
                <option value="other">Other</option></FormField
              >
              <FormField
                label="Ownership"
                label-class="col-md-6 col-xl-3 form-label mb-0"
                as="select"
                v-model="filters.ownership"
                ><option value="">All</option>
                <option value="missing">Non-human identities without an owner</option>
                <option value="inactive">Inactive owner</option></FormField
              >
              <FormField
                label="Source"
                label-class="col-md-6 col-xl-3 form-label mb-0"
                as="select"
                v-model="filters.source"
                ><option value="">All sources</option>
                <option v-for="source in options.sources" :key="source" :value="source">
                  {{ options.applications.find((app) => app.id === source)?.name || source }}
                </option></FormField
              >
              <FormField
                label="Application"
                label-class="col-md-6 col-xl-3 form-label mb-0"
                as="select"
                v-model="filters.applicationId"
                ><option value="">All applications</option>
                <option v-for="app in options.applications" :key="app.id" :value="app.id">
                  {{ app.name }}
                </option></FormField
              >
              <FormField
                label="Linked accounts"
                label-class="col-md-6 col-xl-3 form-label mb-0"
                as="select"
                v-model="filters.hasAccounts"
                ><option value="">Any</option>
                <option value="yes">Has accounts</option>
                <option value="no">No accounts</option></FormField
              >
              <FormField
                label="Sort by"
                label-class="col-md-6 col-xl-3 form-label mb-0"
                as="select"
                v-model="filters.sort"
                ><option value="displayName">Name</option>
                <option value="email">Email</option>
                <option value="createdAt">Created</option></FormField
              >
              <FormField
                label="Order"
                label-class="col-md-6 col-xl-3 form-label mb-0"
                as="select"
                v-model="filters.direction"
                ><option value="ASC">Ascending</option>
                <option value="DESC">Descending</option></FormField
              >
            </div>
            <div class="mt-3 border-top pt-3">
              <h3 class="fs-6">Identity conditions</h3>
              <p class="small text-body-secondary">
                Combine attributes and related access. These conditions also apply alongside the
                quick filters above.
              </p>
              <IdentityFilterEditor v-model="advancedFilter" :request="request" />
            </div>
          </details>
          <div class="col-12 d-flex flex-wrap align-items-center gap-2">
            <AppButton :disabled="busy" type="submit" variant="primary" label="Search" /><AppButton
              :disabled="busy"
              @click="reset"
              label="Reset filters"
            />
          </div>
        </div>
      </form>
    </template>
    <p v-if="error" class="alert alert-danger" role="alert">
      {{ error }} <AppButton @click="load" type="submit" label="Retry" />
    </p>
    <p v-if="busy" role="status">Loading identities…</p>
    <template v-else-if="!error">
      <section v-if="!selected" class="card">
        <div class="p-3 border-bottom">
          <h2 class="fs-5 mb-3">
            Identities <span class="badge rounded-pill text-bg-secondary ms-2">{{ total }}</span>
          </h2>
        </div>
        <TagSelection
          v-model:active="tagging"
          v-model="tagSelection"
          :ids="items.map((item) => item.id)"
          resource="identities"
          :request="request"
          :disabled="busy"
        />
        <div v-if="!items.length" class="text-center text-body-secondary p-4 p-md-5">
          <h3 class="fs-6 mb-2">No identities found</h3>
          <p>Try changing your search or filters.</p>
        </div>
        <div v-else class="table-responsive">
          <table class="table align-top text-nowrap">
            <thead>
              <tr>
                <th v-if="tagging" scope="col"><span class="visually-hidden">Select</span></th>
                <th>Name</th>
                <th>Email</th>
                <th>Type</th>
                <th>Status</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="identity in items" :key="identity.id">
                <td v-if="tagging">
                  <input
                    v-model="tagSelection"
                    type="checkbox"
                    class="form-check-input"
                    :value="identity.id"
                    :aria-label="`Select ${identity.displayName}`"
                  />
                </td>
                <td class="text-nowrap">
                  <a :href="`#identities/${identity.id}`">{{ identity.displayName }}</a>
                </td>
                <td class="text-nowrap">{{ identity.email || '—' }}</td>
                <td class="text-nowrap">
                  {{
                    options.types.find((t) => t.key === identity.kind)?.displayName || identity.kind
                  }}
                </td>
                <td class="text-nowrap">
                  <StatusBadge :status="identity.status" />
                </td>
                <td class="text-nowrap">
                  {{
                    options.applications.find((app) => app.id === identity.source)?.name ||
                    identity.source ||
                    '—'
                  }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 p-3">
          <span
            >{{ total ? offset + 1 : 0 }}–{{ Math.min(offset + items.length, total) }} of
            {{ total }}</span
          ><FormField
            label="Per page"
            label-class="d-flex align-items-center gap-2 mb-0"
            as="select"
            class="form-select w-auto"
            v-model="limit"
            @change="search"
            ><option :value="25">25</option>
            <option :value="50">50</option>
            <option :value="100">100</option></FormField
          ><AppButton
            :disabled="offset === 0"
            @click="page(-1)"
            type="submit"
            label="Previous"
          /><AppButton
            :disabled="offset + limit >= total"
            @click="page(1)"
            type="submit"
            label="Next"
          />
        </div>
      </section>
      <template v-else-if="detail">
        <header class="d-flex flex-wrap align-items-center gap-3 my-4">
          <div
            class="rounded bg-primary-subtle text-primary-emphasis fs-3 fw-semibold p-3"
            aria-hidden="true"
          >
            {{ detail.identity.displayName.trim().slice(0, 1).toUpperCase() }}
          </div>
          <div class="flex-grow-1 text-break">
            <WorkspaceHeading
              :context="
                options.types.find((t) => t.key === detail!.identity.kind)?.displayName ||
                detail.identity.kind
              "
              >{{ detail.identity.displayName }}</WorkspaceHeading
            >
            <p v-if="detail.identity.email" class="text-body-secondary mb-0">
              {{ detail.identity.email }}
            </p>
          </div>
          <StatusBadge :status="detail.identity.status" />
          <AppButton
            :disabled="refreshing"
            @click="refreshIdentity"
            type="submit"
            variant="primary"
            :label="refreshing ? 'Refreshing…' : 'Refresh identity'"
          />
        </header>
        <p v-if="notice" role="status">{{ notice }}</p>
        <p v-if="refreshError" class="alert alert-danger" role="alert">{{ refreshError }}</p>
        <ObjectTags
          :key="detail.identity.id"
          resource="identities"
          :object-ids="[detail.identity.id]"
          :request="request"
          detail
        />
        <nav class="nav nav-tabs gap-2 mb-3" aria-label="Identity details">
          <button
            v-for="tab in detailTabs"
            :key="tab.key"
            class="nav-link"
            :class="{ active: detailTab === tab.key }"
            :aria-pressed="detailTab === tab.key"
            @click="selectDetailTab(tab.key)"
          >
            {{ tab.label }}
          </button>
          <a class="btn btn-outline-secondary" :href="`#accounts?identityId=${detail.identity.id}`"
            >Accounts ({{ detail.accounts.length }}) ↗</a
          >
        </nav>
        <ObjectHistory
          v-if="detailTab === 'history'"
          :key="detail.identity.id"
          embedded
          object-type="identities"
          :subject-id="detail.identity.id"
          :subject-label="detail.identity.displayName"
          :request="request"
        />
        <section v-if="detailTab === 'ownership' && !isHuman" class="card p-3">
          <h2 class="fs-5">Accountability</h2>
          <p>
            Choose the person or workgroup responsible for this identity. This does not link their
            personal accounts or grant their access.
          </p>
          <OwnerSelector
            v-model:identity-id="ownerIdentityId"
            v-model:workgroup-id="ownerWorkgroupId"
            :request="request"
            label="Accountable owner"
            category="person"
            :disabled="busy"
          />
          <AppButton
            :disabled="busy"
            @click="saveOwner"
            class="align-self-start my-3"
            type="submit"
            variant="primary"
            label="Save owner"
          />
        </section>
        <div v-if="detailTab === 'profile'" class="row g-4 mt-0">
          <div class="col-lg-4 col-xl-3">
            <aside class="card p-3 p-md-4">
              <h2 class="fs-5 mb-3">Overview</h2>
              <dl class="d-grid gap-3 mb-0">
                <div>
                  <dt class="text-body-secondary fw-normal small mb-1 text-break">Source</dt>
                  <dd class="mb-0 text-break">
                    {{
                      options.applications.find((app) => app.id === detail!.identity.source)
                        ?.name ||
                      detail.identity.source ||
                      '—'
                    }}
                  </dd>
                </div>
                <div>
                  <dt class="text-body-secondary fw-normal small mb-1 text-break">
                    Linked accounts
                  </dt>
                  <dd class="mb-0 text-break">{{ detail.accounts.length }}</dd>
                </div>
                <div>
                  <dt class="text-body-secondary fw-normal small mb-1 text-break">
                    Observed access
                  </dt>
                  <dd class="mb-0 text-break">{{ detail.grants.length }}</dd>
                </div>
              </dl>
              <details class="border-top mt-4 pt-3">
                <summary>Record details</summary>
                <dl class="d-grid gap-3 mb-0">
                  <div v-for="[key, val] in recordFields" :key="key">
                    <dt class="text-body-secondary fw-normal small mb-1 text-break">
                      {{ label(key) }}
                    </dt>
                    <dd class="mb-0 text-break">
                      <pre class="identity-value text-break mb-0">{{ value(val) }}</pre>
                    </dd>
                  </div>
                </dl>
              </details>
            </aside>
          </div>
          <div class="col-lg-8 col-xl-9">
            <div class="d-grid gap-3">
              <section v-if="isHuman" class="card p-3 p-md-4">
                <h2 class="fs-5">Manager</h2>
                <IdentitySelector
                  v-model="managerId"
                  :request="request"
                  category="person"
                  :exclude-id="detail.identity.id"
                  label="Reports to"
                  title="Choose a manager"
                  :disabled="busy"
                />

                <AppButton
                  :disabled="busy || managerId === (detail.identity.managerId ?? '')"
                  @click="saveOwner"
                  class="align-self-start mt-3"
                  variant="primary"
                  label="Save manager"
                />
                <a
                  class="small mt-3 d-block"
                  :href="`#identities?ownerIdentityId=${detail.identity.id}`"
                  >View non-human identities owned by {{ detail.identity.displayName }}</a
                >
              </section>
              <section v-for="section in sections" :key="section.name" class="card p-3 p-md-4">
                <h2 class="fs-5 mb-3">{{ section.name }}</h2>
                <dl class="row g-4 mb-0">
                  <div class="col-sm-6" v-for="field in section.fields" :key="field.key">
                    <dt class="text-body-secondary fw-normal small mb-1 text-break">
                      {{ field.label }}
                    </dt>
                    <dd class="mb-0 text-break">
                      <pre class="identity-value text-break mb-0">{{ value(field.value) }}</pre>
                    </dd>
                  </div>
                </dl>
              </section>
              <section v-if="!sections.length" class="card p-3 p-md-4 text-center">
                <h2 class="fs-5 mb-3">No visible attributes</h2>
                <p>There are no attributes to display for this identity.</p>
              </section>
            </div>
          </div>
        </div>
        <section v-if="detailTab === 'provisioning'" class="card p-3 p-md-4 mt-4">
          <h2 class="fs-5 mb-3">Provisioning actions</h2>
          <p>
            Latest 100 actions for this identity.
            <AppButton :disabled="refreshing" @click="load" type="submit" label="Reload status" />
          </p>
          <p v-if="!detail.provisioningOperations.length">
            No provisioning actions for this identity.
          </p>
          <div v-else class="table-responsive">
            <table class="table align-top">
              <thead>
                <tr>
                  <th>Application</th>
                  <th>Action</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Requested</th>
                  <th>Finished</th>
                  <th>Attempts / error</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="operation in detail.provisioningOperations" :key="operation.id">
                  <td class="text-wrap text-break">{{ application(operation.applicationId) }}</td>
                  <td class="text-wrap text-break">{{ operation.action }}</td>
                  <td class="text-wrap text-break">
                    <ProvisioningOrigin :origin="operation.origin" />
                  </td>
                  <td class="text-wrap text-break">
                    <span v-if="operation.inherited" class="badge text-bg-secondary me-1"
                      >Source evidence</span
                    >{{ operation.status
                    }}<small class="d-block"
                      >Fulfillment:
                      {{ operation.fulfillment?.replaceAll('_', ' ') || 'unverified' }}</small
                    ><small v-if="operation.verifiedAt" class="d-block"
                      >Verified {{ new Date(operation.verifiedAt).toLocaleString() }}</small
                    >
                  </td>
                  <td class="text-wrap text-break">
                    {{ new Date(operation.createdAt).toLocaleString() }}
                  </td>
                  <td class="text-wrap text-break">
                    {{
                      operation.finishedAt ? new Date(operation.finishedAt).toLocaleString() : '—'
                    }}
                  </td>
                  <td class="text-wrap text-break">
                    {{ operation.attempts }}<br />{{ operation.error }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <IdentityAccess
          v-if="detailTab === 'access'"
          :key="detail.identity.id"
          :identity-id="detail.identity.id"
          :request="request"
        />
      </template>
    </template>
  </section>
</template>

<style scoped>
.identity-value {
  white-space: pre-wrap;
  font: inherit;
}
</style>
