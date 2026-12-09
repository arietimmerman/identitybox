<script setup lang="ts">
import WorkspaceHeading from './WorkspaceHeading.vue';
import AppButton from './AppButton.vue';
import { computed, onMounted, onScopeDispose, reactive, ref, watch } from 'vue';
import type { ApiRequest } from '../api/api-client';
import type { Definition, Results } from '../query-model';
import {
  directoryDefinition,
  reportHash,
  formatReportValue,
  type DirectoryDataset,
} from '../report-directory';
import { directoryHash, directoryOffset } from '../directory-query';
import { downloadCsv } from '../download';
import { usePagedQuery } from '../composables/use-paged-query';
import { useMutation } from '../composables/use-mutation';
import DirectoryResults from './DirectoryResults.vue';
import TagSelection from './TagSelection.vue';
const props = defineProps<{ request: ApiRequest; dataset: DirectoryDataset }>();
const filters = reactive({
  search: '',
  applicationId: '',
  identityId: '',
  accountType: '',
  status: '',
  correlation: '',
});
const definition = computed(() => directoryDefinition(props.dataset, filters));
const columns = ref<Results['columns']>([]),
  tagging = ref(false),
  selected = ref<string[]>([]);
let restoring = false;
const query = usePagedQuery<Results['items'][number], Results>({
  limit: 25,
  errorMessage: 'Unable to load directory',
  fetch: (offset) =>
    props.request('reporting/query', { definition: definition.value, offset, limit: 25 }),
  onPage: (page) => {
    columns.value = page.columns;
    selected.value = [];
    history.replaceState(null, '', directoryHash(props.dataset, filters, page.offset));
  },
});
const { items, total, offset, busy, error } = query;
const exporting = useMutation('Unable to export directory');
const { busy: exportBusy, error: exportError } = exporting;
function download() {
  return exporting.run(async () => {
    const out = await props.request<{ csv: string; filename: string }>('reporting/export', {
      definition: definition.value,
    });
    downloadCsv(out.csv, out.filename);
  });
}
function restore() {
  if (location.hash.split('?')[0] !== '#' + props.dataset) return;
  query.cancel();
  const params = new URLSearchParams(location.hash.split('?')[1]);
  if (params.has('query')) {
    // Legacy advanced directory links retain the complete report definition.
    try {
      const stored = JSON.parse(params.get('query')!) as Definition;
      if (stored.dataset !== props.dataset) throw Error('Unexpected directory dataset');
      location.hash = reportHash(stored);
    } catch {
      error.value = 'Unable to restore search';
    }
    return;
  }
  restoring = true;
  for (const key of Object.keys(filters) as (keyof typeof filters)[])
    filters[key] = params.get(key) ?? '';
  restoring = false;
  void query.load(directoryOffset(params.get('offset') ?? ''));
}
watch(
  filters,
  () => {
    if (!restoring) {
      selected.value = [];
      query.schedule();
    }
  },
  { flush: 'sync' },
);
onMounted(() => {
  restore();
  window.addEventListener('hashchange', restore);
});
onScopeDispose(() => window.removeEventListener('hashchange', restore));
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4">
    <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
      <WorkspaceHeading>{{ dataset === 'accounts' ? 'Accounts' : 'Workgroups' }}</WorkspaceHeading>
      <slot name="actions" />
    </div>
    <div class="d-flex flex-wrap gap-3 align-items-end mb-3">
      <label class="form-label"
        >Search<input class="form-control" type="search" maxlength="200" v-model="filters.search"
      /></label>
      <template v-if="dataset === 'accounts'">
        <label class="form-label"
          >Status<input class="form-control" v-model="filters.status"
        /></label>
        <label class="form-label"
          >Account type<input class="form-control" v-model="filters.accountType"
        /></label>
        <label class="form-label"
          >Correlation<select class="form-select" v-model="filters.correlation">
            <option value="">All accounts</option>
            <option value="unlinked">Uncorrelated</option>
            <option value="linked">Correlated</option>
            <option value="manual">Manually correlated</option>
          </select></label
        >
      </template>
      <a class="btn btn-outline-secondary mb-2" :href="reportHash(definition)">Open in reports</a>
      <AppButton :disabled="busy || exportBusy" @click="download" class="mb-2" label="Export CSV" />
    </div>
    <div v-if="filters.applicationId || filters.identityId" class="d-flex gap-2 mb-3">
      <AppButton
        v-if="filters.applicationId"
        @click="filters.applicationId = ''"
        class="btn-sm"
        type="submit"
        label="Clear application filter"
      />
      <AppButton
        v-if="filters.identityId"
        @click="filters.identityId = ''"
        class="btn-sm"
        type="submit"
        label="Clear identity filter"
      />
    </div>
    <p v-if="exportError" class="alert alert-danger" role="alert">{{ exportError }}</p>
    <TagSelection
      v-if="dataset === 'accounts'"
      v-model:active="tagging"
      v-model="selected"
      :ids="items.flatMap((row) => (row.id ? [row.id] : []))"
      resource="accounts"
      :request="request"
      :disabled="busy"
    />
    <DirectoryResults
      :busy="busy"
      :error="error"
      :total="total"
      :offset="offset"
      :count="items.length"
      :limit="25"
      @page="query.load"
      @retry="query.load(offset)"
    >
      <div class="table-responsive">
        <table class="table table-hover">
          <thead>
            <tr>
              <th v-if="tagging"><span class="visually-hidden">Select</span></th>
              <th v-for="column in columns" :key="column.key">{{ column.label }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in items" :key="row.id">
              <td v-if="tagging">
                <input
                  v-model="selected"
                  type="checkbox"
                  :value="row.id"
                  :aria-label="`Select account ${row.values.username ?? row.id}`"
                />
              </td>
              <td v-for="column in columns" :key="column.key">
                <a
                  v-if="row.id && ['username', 'name', 'id'].includes(column.key)"
                  :href="directoryHash(`${dataset}/${encodeURIComponent(row.id)}`, filters, offset)"
                  >{{ formatReportValue(row.values[column.key]) }}</a
                >
                <span
                  v-else-if="column.key === 'identityName' && row.values[column.key] == null"
                  class="badge text-bg-warning"
                  >Uncorrelated</span
                >
                <span
                  v-else-if="column.key === 'manuallyCorrelated'"
                  :class="row.values[column.key] ? 'badge text-bg-info' : undefined"
                  >{{ row.values[column.key] ? 'Manually correlated' : '—' }}</span
                >
                <span v-else>{{ formatReportValue(row.values[column.key]) }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </DirectoryResults>
  </section>
</template>
