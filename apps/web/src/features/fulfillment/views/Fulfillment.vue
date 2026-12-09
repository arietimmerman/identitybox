<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import { useAsyncResource } from '../../../shared/composables/use-async-resource';
import { usePagedQuery } from '../../../shared/composables/use-paged-query';
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import WorkQueueLayout from '../../../shared/components/WorkQueueLayout.vue';
import WorkQueueTabs from '../../../shared/components/WorkQueueTabs.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import {
  directoryHash,
  directoryOffset,
  readDirectoryQuery,
} from '../../../shared/directory-query';
import FulfillmentDetail from '../components/FulfillmentDetail.vue';
import {
  date,
  groups,
  operationStatus,
  statusLabel,
  type FulfillmentGroup,
  type OperationDetail,
  type Page,
  type Queue,
} from '../fulfillment';

const props = defineProps<{ request: ApiRequest; isAdmin: boolean }>();
const scope = computed(() => (props.isAdmin ? 'all' : 'mine'));
const section = computed(() => (props.isAdmin ? 'fulfillment-admin' : 'fulfillment'));
const result = ref<Queue>({
  items: [],
  total: 0,
  offset: 0,
  limit: 25,
  counts: { needs_attention: 0, in_progress: 0, awaiting_verification: 0, verified: 0 },
});
const selectedId = ref(''),
  showList = ref(false);
const detailPanel = ref<HTMLElement>(),
  applicationFilter = ref<HTMLDetailsElement>();
const search = ref(''),
  appliedSearch = ref(''),
  status = ref(''),
  applicationId = ref(''),
  group = ref<FulfillmentGroup>('needs_attention'),
  offset = ref(0);
const loading = ref(false),
  busy = ref(false),
  error = ref(''),
  notice = ref('');
const comments = ref<Record<string, string>>({}),
  accounts = ref<Record<string, string>>({});
const appSearch = ref(''),
  applications = ref<Page<{ id: string; name: string }>>({
    items: [],
    total: 0,
    offset: 0,
    limit: 25,
  });
const detailResource = useAsyncResource<OperationDetail>('Unable to load fulfillment operation');
const { data: detail, busy: detailLoading, error: detailError } = detailResource;
const appQuery = usePagedQuery<{ id: string; name: string }>({
  limit: 25,
  errorMessage: 'Unable to load applications',
  fetch: (offset) =>
    props.request(
      `fulfillment/applications?${new URLSearchParams({ scope: scope.value, search: appSearch.value, offset: String(offset) })}`,
    ),
  onPage: (page) => {
    applications.value = page;
  },
});
const { busy: appLoading, error: appError } = appQuery;
const applicationName = ref('');
const disabled = computed(() => busy.value || loading.value || detailLoading.value);
const tabs = computed(() =>
  groups.map((item) => ({
    ...item,
    label: `${item.label} (${result.value.counts[item.key].toLocaleString()})`,
  })),
);
const selectedOutside = computed(
  () => detail.value && !result.value.items.some((item) => item.id === detail.value?.id),
);
let generation = 0,
  disposed = false;
let timer: ReturnType<typeof setInterval> | undefined;
function sync() {
  if (disposed) return;
  history.replaceState(
    null,
    '',
    directoryHash(
      selectedId.value ? `${section.value}/${encodeURIComponent(selectedId.value)}` : section.value,
      {
        group: group.value,
        search: appliedSearch.value,
        status: status.value,
        applicationId: applicationId.value,
      },
      offset.value,
    ),
  );
}
async function loadDetail(id: string, quiet = false) {
  await detailResource.load(
    () =>
      props.request<OperationDetail>(`fulfillment/${encodeURIComponent(id)}?scope=${scope.value}`),
    quiet,
  );
  if (detailError.value) detail.value = undefined;
}
async function load(quiet = false) {
  const current = ++generation;
  if (!quiet) loading.value = true;
  error.value = '';
  try {
    const params = new URLSearchParams({
      scope: scope.value,
      group: group.value,
      search: appliedSearch.value,
      status: status.value,
      applicationId: applicationId.value,
      offset: String(offset.value),
    });
    const response = await props.request<Queue>(`fulfillment/queue?${params}`);
    if (current !== generation || disposed) return;
    if (offset.value > 0 && !response.items.length) {
      offset.value = Math.max(0, Math.ceil(response.total / 25) - 1) * 25;
      sync();
      return await load(quiet);
    }
    result.value = response;
    if (!selectedId.value && response.items.length) selectedId.value = response.items[0].id;
    sync();
    if (selectedId.value) await loadDetail(selectedId.value, quiet);
  } catch (e) {
    if (current === generation && !disposed)
      error.value = e instanceof Error ? e.message : 'Unable to load fulfillment queue';
  } finally {
    if (current === generation && !disposed) loading.value = false;
  }
}
async function select(id: string) {
  if (disabled.value) return;
  selectedId.value = id;
  showList.value = false;
  detail.value = undefined;
  notice.value = '';
  sync();
  await loadDetail(id);
  await nextTick();
  detailPanel.value?.focus({ preventScroll: true });
}
function filter(nextGroup = group.value, page = 0) {
  if (disabled.value) return;
  group.value = nextGroup;
  offset.value = page;
  appliedSearch.value = search.value.trim();
  selectedId.value = '';
  detail.value = undefined;
  detailResource.invalidate();
  notice.value = '';
  showList.value = false;
  sync();
  void load();
}
async function act(action: string, body: unknown = {}) {
  if (disabled.value || !detail.value || detail.value.id !== selectedId.value) return;
  const id = selectedId.value;
  busy.value = true;
  notice.value = '';
  detailError.value = '';
  try {
    await props.request(`fulfillment/${id}/${action}`, body, 'POST');
    if (disposed) return;
    if (action === 'attest') delete comments.value[id];
    notice.value =
      action === 'attest'
        ? 'Completion recorded. Source verification is still required.'
        : action === 'verify'
          ? 'Source check queued.'
          : action === 'account'
            ? 'Account selected. Operation queued.'
            : 'Retry queued.';
    await load();
    // A successful mutation must not leave stale action controls after a queue refresh failure.
    if (error.value && selectedId.value) await loadDetail(selectedId.value);
  } catch (e) {
    if (!disposed)
      detailError.value = e instanceof Error ? e.message : 'Unable to update fulfillment';
  } finally {
    if (!disposed) busy.value = false;
  }
}
const loadApplications = (page = 0) => appQuery.load(page);
function chooseApplication(id: string, name = '') {
  if (disabled.value) return;
  applicationId.value = id;
  applicationName.value = name;
  if (applicationFilter.value) applicationFilter.value.open = false;
  filter();
}
function route() {
  generation++;
  detailResource.invalidate();
  const values = readDirectoryQuery(location.hash, [
    'group',
    'search',
    'status',
    'applicationId',
    'offset',
  ]);
  group.value = groups.some((item) => item.key === values.group)
    ? (values.group as FulfillmentGroup)
    : 'needs_attention';
  search.value = appliedSearch.value = values.search;
  status.value = values.status;
  applicationId.value = values.applicationId;
  applicationName.value = '';
  offset.value = directoryOffset(values.offset);
  const path = location.hash.split('?')[0],
    prefix = `#${section.value}/`;
  try {
    selectedId.value = path.startsWith(prefix) ? decodeURIComponent(path.slice(prefix.length)) : '';
  } catch {
    selectedId.value = '';
  }
  detail.value = undefined;
  notice.value = '';
  detailLoading.value = false;
  void load();
}
onMounted(() => {
  route();
  window.addEventListener('hashchange', route);
  timer = setInterval(() => {
    if (!disabled.value) void load(true);
  }, 15000);
});
onUnmounted(() => {
  disposed = true;
  generation++;
  detailResource.invalidate();
  window.removeEventListener('hashchange', route);
  if (timer) clearInterval(timer);
});
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4">
    <WorkspaceHeading>
      {{ isAdmin ? 'Access fulfillment' : 'Fulfillment tasks' }}
    </WorkspaceHeading>
    <p class="text-body-secondary mb-4 fulfillment-intro">
      {{
        isAdmin
          ? 'Track access changes from approved requests and access reviews. Resolve blockers and confirm the application reflects the required access.'
          : 'Complete application changes assigned to you or your workgroup, then track source verification.'
      }}
    </p>
    <WorkQueueTabs
      label="Fulfillment progress"
      :items="tabs"
      :active="group"
      :busy="disabled"
      @change="filter($event as FulfillmentGroup)"
    />
    <div class="d-flex flex-wrap align-items-start gap-2 mb-3">
      <form class="d-flex gap-2 fulfillment-search" @submit.prevent="filter()">
        <input
          v-model="search"
          type="search"
          maxlength="200"
          class="form-control"
          aria-label="Search people, applications or access"
          placeholder="Search people, applications or access"
          :disabled="disabled"
        />
        <AppButton :disabled="disabled" type="submit" label="Search" />
      </form>
      <label class="visually-hidden" for="fulfillment-status">Operation status</label>
      <select
        id="fulfillment-status"
        v-model="status"
        class="form-select fulfillment-status"
        :disabled="disabled"
        @change="filter()"
      >
        <option value="">All statuses</option>
        <option value="needs_account">Select account</option>
        <option value="manual">Manual change required</option>
        <option value="failed">Failed</option>
        <option value="pending">Pending</option>
        <option value="awaiting_verification">Awaiting verification</option>
        <option value="verified">Verified</option>
      </select>
      <AppButton :disabled="disabled" @click="load()" type="submit" label="Refresh" />
    </div>
    <details
      ref="applicationFilter"
      class="mb-3 application-filter"
      @toggle="if (($event.target as HTMLDetailsElement).open) loadApplications();"
    >
      <summary class="small">
        Application:
        {{
          applicationId
            ? applicationName ||
              result.items.find((item) => item.application_id === applicationId)
                ?.application_name ||
              'Selected application'
            : 'All applications'
        }}
      </summary>
      <div class="card p-3 mt-2">
        <form class="d-flex gap-2 mb-2" @submit.prevent="loadApplications()">
          <input
            v-model="appSearch"
            type="search"
            maxlength="200"
            class="form-control"
            aria-label="Search fulfillment applications"
            placeholder="Search applications"
            :disabled="appLoading || disabled"
          />
          <AppButton :disabled="appLoading || disabled" type="submit" label="Search" />
        </form>
        <p v-if="appError" class="text-danger" role="alert">{{ appError }}</p>
        <div class="list-group list-group-flush">
          <button
            class="list-group-item list-group-item-action"
            :disabled="disabled"
            @click="chooseApplication('')"
          >
            All applications
          </button>
          <button
            v-for="application in applications.items"
            :key="application.id"
            class="list-group-item list-group-item-action"
            :disabled="disabled || appLoading"
            @click="chooseApplication(application.id, application.name)"
          >
            {{ application.name }}
          </button>
        </div>
        <DirectoryPager
          v-if="applications.total > 25"
          :total="applications.total"
          :offset="applications.offset"
          :count="applications.items.length"
          :limit="25"
          :disabled="appLoading || disabled"
          label="Fulfillment application pages"
          @page="loadApplications"
        />
        <p
          v-if="!appLoading && !appError && !applications.items.length"
          class="small text-body-secondary mt-2 mb-0"
        >
          No applications with fulfillment operations match.
        </p>
      </div>
    </details>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="loading && !result.items.length" role="status">Loading fulfillment queue…</p>
    <WorkQueueLayout
      v-model:show-list="showList"
      :busy="disabled"
      list-label="Fulfillment queue"
      browse-label="Browse operations"
      return-label="Return to operation"
    >
      <template #list>
        <div class="card overflow-hidden">
          <div class="px-3 py-2 border-bottom small text-body-secondary">
            {{ result.total.toLocaleString() }} operations · oldest first
          </div>
          <p
            v-if="!loading && !error && !result.items.length"
            class="p-3 mb-0 text-body-secondary"
            role="status"
          >
            {{
              group === 'needs_attention' && !search && !applicationId && !status
                ? 'No operations need attention. Check the other tabs for changes still processing or awaiting verification.'
                : 'No operations match these filters.'
            }}
          </p>
          <div class="list-group list-group-flush">
            <button
              v-for="op in result.items"
              :key="op.id"
              class="list-group-item list-group-item-action p-3"
              :aria-current="selectedId === op.id ? 'true' : undefined"
              :disabled="disabled"
              @click="select(op.id)"
            >
              <strong class="d-block">{{ op.identity_name || 'Identity unavailable' }}</strong>
              <span class="d-block small text-body-secondary">{{ op.application_name }}</span>
              <span class="d-block my-2"
                >{{ op.request_action === 'remove' ? 'Remove' : 'Grant' }}
                {{ op.access_name || 'application access'
                }}<span v-if="op.access_count > 1" class="small text-body-secondary">
                  +{{ op.access_count - 1 }} more</span
                ></span
              >
              <StatusBadge :status="operationStatus(op)" :label="statusLabel(op)" />
              <small class="d-block text-body-secondary mt-2"
                >Created {{ date(op.created_at) }}</small
              >
            </button>
          </div>
          <DirectoryPager
            :total="result.total"
            :offset="offset"
            :count="result.items.length"
            :limit="25"
            :disabled="disabled"
            label="Fulfillment queue pages"
            @page="filter(group, $event)"
          />
        </div>
      </template>
      <div ref="detailPanel" tabindex="-1" aria-label="Fulfillment operation detail">
        <p v-if="detailError" class="alert alert-danger" role="alert">
          {{ detailError }}
          <AppButton
            :disabled="disabled"
            @click="loadDetail(selectedId)"
            class="btn-sm"
            type="submit"
            variant="link"
            label="Reload operation"
          />
        </p>
        <p v-if="detailLoading" role="status">Loading operation…</p>
        <p v-if="selectedOutside && !loading" class="small text-body-secondary">
          The selected operation is outside the current queue filters. Its current state is shown
          below.
        </p>
        <FulfillmentDetail
          v-if="detail && detail.id === selectedId"
          :key="`${detail.id}:${detail.fulfillment}:${detail.status}:${detail.attempts}`"
          :request="request"
          :operation="detail"
          :scope="scope"
          :is-admin="isAdmin"
          :busy="disabled"
          :comment="comments[detail.id] || ''"
          :account="accounts[detail.id] || ''"
          @update:comment="comments[detail.id] = $event"
          @update:account="accounts[detail.id] = $event"
          @act="act"
        />
        <div v-else-if="!detailLoading && !detailError" class="card p-4 text-body-secondary">
          Select an operation to see the required access, next step and verification evidence.
        </div>
      </div>
    </WorkQueueLayout>
  </section>
</template>
<style scoped>
.fulfillment-intro {
  max-width: 58rem;
}
.fulfillment-search {
  flex: 1 1 24rem;
  min-width: 0;
}
.fulfillment-search input {
  min-width: 0;
}
.fulfillment-status {
  width: auto;
  max-width: 100%;
}
.application-filter {
  max-width: 34rem;
}
</style>
