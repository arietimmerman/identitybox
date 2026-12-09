<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import TenantAdministration from '../../tenants/views/TenantAdministration.vue';
import MetricCollectionTask from '../../dashboard/components/MetricCollectionTask.vue';
import { useMutation } from '../../../shared/composables/use-mutation';
import type { ApiRequest } from '../../../shared/api/api-client';

import { computed, onMounted, onUnmounted, ref } from 'vue';
import OwnershipTasks from '../../../features/identities/components/OwnershipTasks.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';

const tenantForksOpen = ref(false);
const props = defineProps<{
  readOnly?: boolean;
  request: ApiRequest;
}>();
type Application = {
  id: string;
  name: string;
  connectorType: string | null;
  status: string;
  canAggregate: boolean;
};
type IdentityType = { key: string; displayName: string };
type Schedule = {
  id: string;
  version: number;
  kind: 'aggregation' | 'identity_refresh' | 'duty_scan';
  applicationId: string | null;
  identityType: string | null;
  intervalMinutes: number;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastError: string | null;
  name: string;
};
const schedules = ref<Schedule[]>([]),
  applications = ref<Application[]>([]),
  identityTypes = ref<IdentityType[]>([]);
const aggregationTasks = ref<any[]>([]);
const uploadApplication = ref<Application | null>(null),
  uploadFile = ref<File | null>(null);
const refreshes = ref<any[]>([]),
  dutyScans = ref<any[]>([]);
const error = ref(''),
  notice = ref('');
const { busy, run: perform } = useMutation('Task operation failed', error, notice);
const form = ref({
  id: '',
  version: 0,
  kind: 'aggregation' as Schedule['kind'],
  applicationId: '',
  identityType: 'human',
  intervalMinutes: 1440,
  enabled: true,
});
const selectedTaskId = ref('');
const taskRows = computed(() => [
  {
    id: 'duty_scan',
    kind: 'duty_scan' as const,
    label: 'Evaluate segregation of duties',
    description: 'Check conflicting access across all identities',
    applicationId: null,
    identityType: null,
    schedule: schedules.value.find((item) => item.kind === 'duty_scan'),
  },
  ...applications.value
    .filter((app) => app.canAggregate)
    .map((app) => ({
      id: `aggregation:${app.id}`,
      kind: 'aggregation' as const,
      label: `${app.connectorType === 'csv' ? 'Import' : 'Aggregate'} ${app.name}`,
      description:
        app.connectorType === 'csv'
          ? 'Upload a CSV file to import accounts and entitlements'
          : 'Import accounts and entitlements from this application',
      applicationId: app.id,
      identityType: null,
      schedule: schedules.value.find(
        (item) => item.kind === 'aggregation' && item.applicationId === app.id,
      ),
    })),
  ...identityTypes.value.map((type) => ({
    id: `identity_refresh:${type.key}`,
    kind: 'identity_refresh' as const,
    label: `Refresh ${type.displayName} identities`,
    description:
      'Refresh active identities’ attributes, queue attribute sync, and trigger role rules when identity data changes.',
    applicationId: null,
    identityType: type.key,
    schedule: schedules.value.find(
      (item) => item.kind === 'identity_refresh' && item.identityType === type.key,
    ),
  })),
]);
const selectedTask = computed(() =>
  taskRows.value.find((task) => task.id === selectedTaskId.value),
);
let poller: ReturnType<typeof setInterval> | undefined;
async function load() {
  const result = await props.request<{
    aggregationTasks: any[];
    schedules: Schedule[];
    refreshes: any[];
    dutyScans: any[];
    applications: Application[];
    identityTypes: IdentityType[];
  }>('tasks');
  aggregationTasks.value = result.aggregationTasks ?? [];
  dutyScans.value = result.dutyScans ?? [];
  schedules.value = result.schedules;
  refreshes.value = result.refreshes;
  applications.value = result.applications;
  identityTypes.value = result.identityTypes;
}

function edit(schedule: Schedule) {
  form.value = {
    id: schedule.id,
    version: schedule.version,
    kind: schedule.kind,
    applicationId: schedule.applicationId ?? '',
    identityType: schedule.identityType ?? 'human',
    intervalMinutes: schedule.intervalMinutes,
    enabled: schedule.enabled,
  };
}
function reset() {
  selectedTaskId.value = '';
  form.value = {
    id: '',
    version: 0,
    kind: 'aggregation',
    applicationId: '',
    identityType: identityTypes.value[0]?.key ?? 'human',
    intervalMinutes: 1440,
    enabled: true,
  };
}
function configureTask(task: NonNullable<typeof selectedTask.value>) {
  selectedTaskId.value = task.id;
  if (task.schedule) edit(task.schedule);
  else
    form.value = {
      id: '',
      version: 0,
      kind: task.kind,
      applicationId: task.applicationId ?? '',
      identityType: task.identityType ?? identityTypes.value[0]?.key ?? 'human',
      intervalMinutes: 1440,
      enabled: true,
    };
}
async function save() {
  await perform(async () => {
    const payload = {
      ...form.value,
      ...(form.value.id ? {} : { version: undefined }),
      ...(form.value.kind === 'aggregation'
        ? { identityType: undefined }
        : form.value.kind === 'duty_scan'
          ? { applicationId: undefined, identityType: undefined }
          : { applicationId: undefined }),
    };
    await props.request(
      form.value.id ? `tasks/schedules/${form.value.id}` : 'tasks/schedules',
      payload,
      form.value.id ? 'PUT' : 'POST',
    );
    await load();
    reset();
    notice.value = 'Schedule saved.';
  });
}
async function runNow(schedule: Schedule) {
  await perform(async () => {
    if (
      schedule.kind === 'aggregation' &&
      applications.value.find((app) => app.id === schedule.applicationId)?.connectorType === 'csv'
    )
      throw new Error(
        'CSV imports need a file. Use Applications → Imports to upload and aggregate.',
      );
    const result = await props.request<any>(`tasks/schedules/${schedule.id}/run`, {});
    await load();
    notice.value =
      schedule.kind === 'duty_scan'
        ? 'Segregation of duties evaluation queued.'
        : schedule.kind === 'aggregation'
          ? 'Aggregation queued. It continues in the background when you leave this page.'
          : 'Identity refresh task queued.';
  });
}
async function runAggregation(applicationId: string, csv?: string) {
  await props.request(`tasks/aggregations/${applicationId}/run`, csv === undefined ? {} : { csv });
  await load();
  notice.value = 'Aggregation queued. It continues in the background when you leave this page.';
}
async function startAggregation(applicationId: string) {
  await perform(() => runAggregation(applicationId));
}
async function upload() {
  await perform(async () => {
    if (!uploadApplication.value || !uploadFile.value) throw new Error('Choose a CSV file');
    if (uploadFile.value.size > 5 * 1024 * 1024) throw new Error('CSV files must be at most 5 MB');
    await runAggregation(uploadApplication.value.id, await uploadFile.value.text());
    uploadApplication.value = null;
    uploadFile.value = null;
  });
}
async function retryAggregation(id: string) {
  await perform(async () => {
    await props.request(`tasks/aggregations/${id}/retry`, {});
    await load();
    notice.value = 'Aggregation queued for retry.';
  });
}
async function runDutyScan() {
  await perform(async () => {
    await props.request('segregation-of-duties/scans', {});
    await load();
    notice.value = 'Segregation of duties evaluation queued.';
  });
}
async function runIdentityType(identityType: string) {
  await perform(async () => {
    const task = await props.request<any>(
      `identity-configuration/types/${identityType}/refresh-tasks`,
      {},
    );
    const result = await props.request<any>(
      `identity-configuration/types/${identityType}/refresh-tasks/${task.id}/run`,
      {},
    );
    await load();
    notice.value = `Identity refresh ${result.status}. All batches will process automatically.`;
  });
}
onMounted(() => {
  void perform(load);
  poller = setInterval(() => {
    if (!busy.value) void load().catch(() => undefined);
  }, 3000);
});
onUnmounted(() => {
  if (poller) clearInterval(poller);
});
</script>

<template>
  <section class="container-fluid px-3 px-lg-4 py-4 tasks-page">
    <div class="d-flex align-items-center justify-content-between mb-3">
      <WorkspaceHeading>Tasks</WorkspaceHeading>
      <AppButton
        v-if="!readOnly"
        @click="tenantForksOpen = true"
        type="submit"
        label="Tenant forks"
      />
    </div>
    <TenantAdministration
      v-if="!readOnly"
      :open="tenantForksOpen"
      :request="request"
      @close="tenantForksOpen = false"
    />
    <p class="text-body-secondary mb-4">Run a task now or view and configure when it runs.</p>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <MetricCollectionTask :request="request" />
    <OwnershipTasks :request="request" />
    <section class="card p-4">
      <div class="p-3 border-bottom">
        <h2 class="fs-5 mb-3">
          Available tasks
          <span class="badge rounded-pill text-bg-secondary ms-2">{{ taskRows.length }}</span>
        </h2>
        <p>Choose a task to run it or manage its schedule.</p>
        <details class="small text-body-secondary">
          <summary>What does identity refresh do?</summary>
          <ul class="mt-2 mb-2">
            <li>
              Recalculates attributes for active identities of the selected type: applies source
              mappings and transforms, then the ordered refresh rules.
            </li>
            <li>
              Queues updates for applicable, enabled attribute sync settings or application
              provisioning policies. A background worker applies the configured update mappings to
              existing accounts; attribute sync does not create missing accounts.
            </li>
            <li>
              When identity data changes, queues automatic role assignment rules for background
              evaluation. This updates rule-based assignments and can lead to access provisioning.
              Unchanged identity data does not trigger role reevaluation.
            </li>
          </ul>
          <p class="mb-2">
            Refresh uses account data already imported into Limosa Identitybox. Run application
            aggregation first if you need fresh source data.
          </p>
          <p class="mb-0">
            A successful refresh means identity processing has finished. Role evaluation and
            provisioning may still be pending; check the identity’s provisioning history for account
            and access outcomes.
          </p>
        </details>
      </div>
      <div v-if="!taskRows.length" class="text-center text-body-secondary p-4 p-md-5">
        <h3 class="fs-6 mb-2">No tasks available</h3>
        <p>Configure an application or identity type to make tasks available.</p>
      </div>
      <div
        v-for="task in taskRows"
        :key="task.id"
        class="d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3 py-3 border-bottom"
      >
        <div>
          <strong class="d-block">{{ task.label }}</strong
          ><small class="d-block text-body-secondary mt-1">{{ task.description }}</small
          ><small v-if="task.schedule" class="d-block text-body-secondary mt-1">{{
            task.schedule.enabled
              ? `Scheduled every ${task.schedule.intervalMinutes} minutes · next ${task.schedule.nextRunAt ? new Date(task.schedule.nextRunAt).toLocaleString() : 'pending'}`
              : 'Schedule paused'
          }}</small
          ><small v-else class="d-block text-body-secondary mt-1">{{
            task.kind === 'aggregation' &&
            applications.find((app) => app.id === task.applicationId)?.connectorType === 'csv'
              ? 'Manual file upload'
              : 'No schedule configured'
          }}</small
          ><small v-if="task.schedule?.lastError" class="text-danger">{{
            task.schedule.lastError
          }}</small>
        </div>
        <div class="d-flex flex-wrap gap-2 mt-3">
          <AppButton
            :disabled="
              busy ||
              (task.kind === 'aggregation' &&
                applications.find((app) => app.id === task.applicationId)?.status !== 'active')
            "
            @click="
              task.kind === 'duty_scan'
                ? runDutyScan()
                : task.kind === 'identity_refresh'
                  ? runIdentityType(task.identityType!)
                  : applications.find((app) => app.id === task.applicationId)?.connectorType ===
                      'csv'
                    ? ((uploadApplication = applications.find(
                        (app) => app.id === task.applicationId,
                      )!),
                      (uploadFile = null))
                    : task.schedule
                      ? runNow(task.schedule)
                      : startAggregation(task.applicationId!)
            "
            type="submit"
            variant="primary"
            :label="
              task.kind === 'aggregation' &&
              applications.find((app) => app.id === task.applicationId)?.connectorType === 'csv'
                ? 'Upload CSV'
                : 'Run now'
            "
          /><AppButton
            v-if="
              task.kind !== 'aggregation' ||
              applications.find((app) => app.id === task.applicationId)?.connectorType !== 'csv'
            "
            :disabled="busy"
            @click="configureTask(task)"
            type="submit"
            :label="task.schedule ? 'View / configure schedule' : 'Configure schedule'"
          />
        </div>
      </div>
    </section>
    <section v-if="uploadApplication" class="card p-4 mt-4" aria-label="Upload CSV for aggregation">
      <h2 class="fs-5">Import {{ uploadApplication.name }}</h2>
      <p class="text-body-secondary">
        Upload a CSV file (up to 5 MB). The import runs in the background.
      </p>
      <label class="form-label"
        >CSV file<input
          type="file"
          accept=".csv,text/csv"
          class="form-control"
          :disabled="busy"
          @change="uploadFile = ($event.target as HTMLInputElement).files?.[0] ?? null"
      /></label>
      <div class="d-flex gap-2 mt-2">
        <AppButton
          :disabled="busy || !uploadFile"
          @click="upload"
          type="submit"
          variant="primary"
          label="Queue import"
        /><AppButton
          :disabled="busy"
          @click="
            uploadApplication = null;
            uploadFile = null;
          "
          type="submit"
          label="Cancel upload"
        />
      </div>
    </section>
    <form v-if="selectedTask" class="card p-4 mt-4" @submit.prevent="save">
      <div class="d-flex align-items-start justify-content-between gap-3 mb-3">
        <div>
          <h2 class="fs-5 mb-3">{{ form.id ? 'Configure schedule' : 'Create schedule' }}</h2>
          <p class="mb-0">{{ selectedTask.label }}</p>
        </div>
        <AppButton :disabled="busy" @click="reset" label="Cancel" />
      </div>
      <fieldset :disabled="busy" class="row g-3">
        <div class="col-md-6">
          <label for="task-interval" class="form-label">Repeat every (minutes)</label>
          <input
            id="task-interval"
            class="form-control"
            v-model.number="form.intervalMinutes"
            type="number"
            min="5"
            max="525600"
            step="1"
            required
            aria-describedby="task-interval-help"
          />
          <div id="task-interval-help" class="form-text">Between 5 minutes and 365 days.</div>
        </div>
        <div class="col-md-6 d-flex align-items-center">
          <div class="form-check">
            <input
              id="task-enabled"
              class="form-check-input"
              v-model="form.enabled"
              type="checkbox"
            />
            <label for="task-enabled" class="form-check-label">Schedule enabled</label>
          </div>
        </div>
        <div class="col-12 d-flex justify-content-end border-top pt-3">
          <AppButton
            :disabled="busy"
            type="submit"
            variant="primary"
            :label="busy ? 'Saving…' : form.id ? 'Save schedule' : 'Create schedule'"
          />
        </div>
      </fieldset>
      <p v-if="form.kind === 'aggregation'" class="form-text mb-0 mt-3">
        Aggregation runs in the background. Limosa Identitybox, Entra, SCIM and configured web-services
        connectors support scheduled aggregation. CSV imports require a file upload.
      </p>
    </form>
    <section class="card p-4 mt-4">
      <div class="p-3 border-bottom">
        <h2 class="fs-5 mb-3">Current and recent runs</h2>
        <p>
          Progress updates automatically. Refresh tasks continue processing when you leave this
          page.
        </p>
      </div>
      <div class="table-responsive">
        <table class="table align-top">
          <thead>
            <tr>
              <th>Task</th>
              <th>Status</th>
              <th>Progress / results</th>
              <th>Started</th>
              <th>Finished</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="run in dutyScans" :key="run.id">
              <td>Segregation of duties</td>
              <td>
                <span v-if="run.inherited" class="badge text-bg-secondary">Source evidence</span
                ><StatusBadge v-else :status="run.status" />
              </td>
              <td>{{ run.processed_count }} identities · {{ run.violation_count }} conflicts</td>
              <td>{{ new Date(run.created_at).toLocaleString() }}</td>
              <td>{{ run.finished_at ? new Date(run.finished_at).toLocaleString() : '—' }}</td>
              <td>
                <span v-if="run.last_error" class="text-danger">{{ run.last_error }} </span
                ><a href="#segregation-of-duties">View findings</a>
              </td>
            </tr>
            <tr v-for="task in aggregationTasks" :key="task.id">
              <td>
                Aggregation ·
                {{
                  applications.find((app) => app.id === task.application_id)?.name ?? 'Application'
                }}
              </td>
              <td>
                <span v-if="task.inherited" class="badge text-bg-secondary">Source evidence</span
                ><StatusBadge v-else :status="task.status" /><small class="d-block"
                  >Attempt {{ task.attempts }} / 3</small
                >
              </td>
              <td>
                {{ task.status === 'succeeded' ? 'Imported' : 'Downloaded' }}
                {{ task.account_count ?? 0 }} accounts ·
                {{ task.authorization_count ?? 0 }} entitlements ·
                {{ task.membership_count ?? 0 }} memberships
              </td>
              <td>{{ new Date(task.created_at).toLocaleString() }}</td>
              <td>{{ task.finished_at ? new Date(task.finished_at).toLocaleString() : '—' }}</td>
              <td class="text-wrap">
                <span v-if="task.status === 'queued'">Waiting for background worker</span
                ><span v-if="task.error" class="text-danger">{{
                  task.run_error || task.error
                }}</span
                ><small
                  v-if="!task.inherited && task.status === 'failed' && task.attempts < 3"
                  class="d-block"
                  >Automatic retry after
                  {{ new Date(task.next_attempt_at).toLocaleString() }}</small
                ><AppButton
                  v-if="!task.inherited && task.status === 'failed'"
                  :disabled="busy"
                  @click="retryAggregation(task.id)"
                  class="btn-sm d-block mt-2"
                  type="submit"
                  variant="outline-primary"
                  label="Retry aggregation"
                />
              </td>
            </tr>
            <tr v-for="task in refreshes" :key="task.id">
              <td>
                Identity refresh ·
                {{
                  identityTypes.find((item) => item.key === task.identityType)?.displayName ??
                  task.identityType
                }}
              </td>
              <td>
                <span v-if="task.inherited" class="badge text-bg-secondary">Source evidence</span
                ><StatusBadge v-else :status="task.status" />
              </td>
              <td>{{ task.processedCount }} / {{ task.totalCount }}</td>
              <td>{{ new Date(task.createdAt).toLocaleString() }}</td>
              <td>{{ task.finishedAt ? new Date(task.finishedAt).toLocaleString() : '—' }}</td>
              <td class="text-wrap">
                <span>{{
                  task.error ??
                  (task.status === 'queued' ? 'Waiting for worker · continues automatically' : '')
                }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p
        v-if="!aggregationTasks.length && !refreshes.length && !dutyScans.length"
        class="text-center text-body-secondary p-4 p-md-5"
      >
        No task runs yet.
      </p>
    </section>
    <div class="d-flex flex-wrap gap-2 mt-3">
      <AppButton :disabled="busy" @click="perform(load)" type="submit" label="Refresh monitor" />
    </div>
  </section>
</template>
