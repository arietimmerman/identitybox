<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import { useAsyncResource } from '../../../shared/composables/use-async-resource';
import { useMutation } from '../../../shared/composables/use-mutation';
import { downloadCsv } from '../../../shared/download';
import { formatReportValue as format } from '../../../shared/report-directory';
import FormField from '../../../shared/components/FormField.vue';
import ReportColumnsEditor from '../components/ReportColumnsEditor.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { computed, onMounted, onScopeDispose, ref, watch } from 'vue';
import TagSelection from '../../../shared/components/TagSelection.vue';
import QueryFilter from '../../../shared/components/QueryFilter.vue';
import {
  empty,
  initial,
  type Catalog,
  type Definition,
  type Filter,
  type Results,
} from '../../../shared/query-model';
const props = defineProps<{
  request: ApiRequest;
}>();
type Saved = {
  id: string;
  name: string;
  description: string;
  visibility: 'private' | 'shared';
  version: number;
  editable: boolean;
  dataset?: string;
  definition?: Definition;
};
const catalog = ref<Catalog>({}),
  reports = ref<Saved[]>([]),
  def = ref<Definition>(initial()),
  selected = ref<Saved>();
const panel = ref('filters'),
  error = ref(''),
  result = ref<Results>(),
  lastRun = ref('');
const name = ref(''),
  description = ref(''),
  visibility = ref('private'),
  library = ref('mine'),
  search = ref(''),
  datasetFilter = ref('');
const deleting = ref(false),
  related = ref<Results>(),
  relatedQuery = ref<Definition>(),
  relatedTitle = ref('');
const data = computed(() => catalog.value[def.value.dataset]);
const snapshot = () => JSON.stringify(def.value);
const stale = computed(() => !!result.value && lastRun.value !== snapshot());
const visibleReports = computed(() =>
  reports.value.filter(
    (r) =>
      (library.value === 'mine' ? r.editable : r.visibility === 'shared') &&
      r.name.toLowerCase().includes(search.value.toLowerCase()) &&
      (!datasetFilter.value || r.dataset === datasetFilter.value),
  ),
);
const detailOptions = computed(() => {
  const options: { key: string; label: string; target: string }[] = [];
  function walk(dataset: string, path: string[], labels: string[], many: boolean) {
    if (path.length === 3) return;
    for (const [key, r] of Object.entries(catalog.value[dataset]?.relations ?? {})) {
      if (many && r.many) continue;
      const p = [...path, key],
        l = [...labels, r.label];
      options.push({ key: p.join('.'), label: l.join(' → '), target: r.target });
      walk(r.target, p, l, many || r.many);
    }
  }
  if (data.value) walk(def.value.dataset, [], [], false);
  return options;
});
const detailTarget = computed(
  () => detailOptions.value.find((o) => o.key === def.value.detail?.path)?.target,
);
const fields = computed(() => {
  const list = (dataset: string, prefix = '') => [
    ...(catalog.value[dataset]?.fields ?? []).map((f) => ({
      ...f,
      key: prefix + f.key,
      label: (prefix ? 'Detail · ' : '') + f.label,
    })),
    ...Object.entries(catalog.value[dataset]?.relations ?? {}).map(([key, r]) => ({
      key: prefix + key + '.count',
      label: (prefix ? 'Detail · ' : '') + r.label + ' count',
      type: 'number',
      multi: false,
      operators: [],
    })),
  ];
  return [
    ...list(def.value.dataset),
    ...(detailTarget.value ? list(detailTarget.value, 'detail.') : []),
  ];
});

const numericFields = computed(() => fields.value.filter((f) => f.type === 'number' && !f.multi));
const summary = computed(() => def.value.groups.length > 0 || def.value.measures.length > 0);
const outputFields = computed(() =>
  summary.value
    ? [
        ...def.value.groups.map((key) => ({
          key,
          label: fields.value.find((f) => f.key === key)?.label ?? key,
        })),
        ...def.value.measures.map((m, i) => ({
          key: `measure${i}`,
          label:
            m.op === 'count'
              ? 'Row count'
              : m.op === 'distinct'
                ? 'Distinct starting records'
                : `${m.op} ${m.field}`,
        })),
      ]
    : def.value.columns.map((key) => ({
        key,
        label: fields.value.find((f) => f.key === key)?.label ?? key,
      })),
);
const { busy, run: action } = useMutation('Request failed', error);
async function refresh() {
  reports.value = await props.request<Saved[]>('reports');
}
async function validated() {
  const v = await props.request<{ definition: Definition; expression: string }>(
    'reporting/validate',
    { definition: def.value },
  );
  def.value = v.definition;

  return v.definition;
}
let active = true;
async function run(offset = 0) {
  await action(async () => {
    const definition = await validated();
    const fingerprint = snapshot();
    const response = await props.request<Results>('reporting/query', {
      definition,
      offset,
      limit: 25,
    });
    if (!active) return;
    result.value = response;
    lastRun.value = fingerprint;
  });
}
function reset(dataset = def.value.dataset) {
  def.value = initial(dataset);
  selected.value = undefined;
  name.value = '';
  description.value = '';
  visibility.value = 'private';

  result.value = undefined;
  related.value = undefined;
  error.value = '';
  deleting.value = false;
  panel.value = 'filters';
}
function newSearch() {
  reset();
}
async function open(r: Saved) {
  await action(async () => {
    const saved = await props.request<Saved>('reports/' + r.id);
    selected.value = saved;
    def.value = saved.definition!;
    name.value = saved.name;
    description.value = saved.description;
    visibility.value = saved.visibility;

    result.value = undefined;
    related.value = undefined;
    deleting.value = false;
  });
}
async function save(copy = false) {
  await action(async () => {
    const definition = await validated();
    const current = selected.value;
    const updating = current?.editable && !copy;
    selected.value = await props.request<Saved>(
      updating ? 'reports/' + current.id : 'reports',
      {
        definition,
        name: name.value,
        description: description.value,
        visibility: visibility.value,
        ...(updating ? { version: current.version } : {}),
      },
      updating ? 'PUT' : 'POST',
    );
    await refresh();
    panel.value = 'library';
  });
}
async function remove() {
  await action(async () => {
    if (!selected.value) return;
    await props.request(
      'reports/' + selected.value.id,
      { version: selected.value.version },
      'DELETE',
    );
    reset();
    await refresh();
    panel.value = 'library';
  });
}
async function download() {
  await action(async () => {
    const definition = await validated();
    const out = await props.request<{ csv: string; filename: string }>('reporting/export', {
      definition,
    });
    downloadCsv(out.csv, out.filename);
  });
}
function changeDetail(path: string) {
  if (path) def.value.detail = { path, filter: empty() };
  else delete def.value.detail;
  def.value.columns = def.value.columns.filter((c) => !c.startsWith('detail.'));
  def.value.groups = [];
  def.value.measures = [];
  def.value.order = [];
}
function addMeasure() {
  def.value.measures.push({ op: 'distinct' });
  def.value.order = [];
}
function addGroup() {
  const first = fields.value.find((f) => !f.multi && !def.value.groups.includes(f.key));
  if (first) {
    def.value.groups.push(first.key);
    if (!def.value.measures.length) addMeasure();
    def.value.order = [];
  }
}
function template(key: string) {
  reset(
    key === 'pendingApprovals'
      ? 'approvals'
      : key === 'pendingRequests'
        ? 'accessRequests'
        : key === 'unlinked'
          ? 'accounts'
          : 'identities',
  );
  const condition = (field: string, value: unknown): Filter => ({
    kind: 'condition',
    field,
    op: 'eq',
    value,
  });
  if (key === 'pendingApprovals' || key === 'pendingRequests')
    def.value.filter = condition('status', 'pending');
  if (key === 'inactive')
    def.value.filter = {
      kind: 'all',
      children: [
        condition('status', 'inactive'),
        {
          kind: 'relation',
          relation: 'accounts',
          mode: 'any',
          filter: condition('status', 'active'),
        },
      ],
    };
  if (key === 'unlinked')
    def.value.filter = { kind: 'relation', relation: 'identity', mode: 'none', filter: empty() };
  if (key === 'role')
    def.value.filter = {
      kind: 'relation',
      relation: 'roles',
      mode: 'any',
      filter: { kind: 'condition', field: 'name', op: 'eq', value: '' },
    };
  if (key === 'privileged')
    def.value.filter = {
      kind: 'relation',
      relation: 'accounts',
      mode: 'any',
      filter: {
        kind: 'relation',
        relation: 'entitlements',
        mode: 'any',
        filter: condition('privileged', true),
      },
    };
  if (key === 'counts') {
    reset('applications');
    def.value.groups = ['name'];
    def.value.measures = [{ op: 'sum', field: 'accounts.count' }];
  }
}
async function drill(row: Results['items'][number]) {
  if (stale.value) return;
  const rootFilters: Filter[] = [def.value.filter],
    detailFilters: Filter[] = [def.value.detail?.filter ?? empty()];
  for (const key of def.value.groups) {
    const value = row.values[key];
    const node: Filter = {
      kind: 'condition',
      field: key.replace(/^detail\./, ''),
      op: value == null ? 'isNull' : 'eq',
      ...(value == null ? {} : { value }),
    };
    const predicate: Filter = key.endsWith('.count')
      ? {
          kind: 'relation',
          relation: key.replace(/^detail\./, '').replace(/\.count$/, ''),
          mode: 'count',
          filter: empty(),
          op: 'eq',
          value: Number(value),
        }
      : node;
    (key.startsWith('detail.') ? detailFilters : rootFilters).push(predicate);
  }
  def.value.filter = { kind: 'all', children: rootFilters };
  if (def.value.detail) def.value.detail.filter = { kind: 'all', children: detailFilters };
  def.value.groups = [];
  def.value.measures = [];
  def.value.order = [];

  await run();
}
async function showRelated(row: Results['items'][number], key: string) {
  if (stale.value || !row.id) return;
  await action(async () => {
    const path = key.replace(/\.count$/, '');
    const detail = path.startsWith('detail.') ? `${def.value.detail!.path}.${path.slice(7)}` : path;
    const option = detailOptions.value.find((o) => o.key === detail);
    if (!option)
      throw new Error('Choose this relationship as your starting dataset to explore its records.');
    const d = initial(def.value.dataset);
    d.filter = { kind: 'condition', field: 'id', op: 'eq', value: row.id };
    d.detail = { path: detail, filter: empty() };
    d.columns = catalog.value[option.target].fields
      .filter((f) => !['createdAt', 'updatedAt'].includes(f.key))
      .slice(0, 6)
      .map((f) => 'detail.' + f.key);
    relatedQuery.value = d;
    relatedTitle.value = option.label;
    related.value = await props.request<Results>('reporting/query', { definition: d, limit: 25 });
  });
}
async function relatedPage(offset: number) {
  await action(async () => {
    related.value = await props.request<Results>('reporting/query', {
      definition: relatedQuery.value,
      offset,
      limit: 25,
    });
  });
}
function recordHash(id = '', offset = result.value?.offset ?? 0) {
  const params = new URLSearchParams({ query: JSON.stringify(def.value) });
  if (offset) params.set('offset', String(offset));
  return `#${id ? def.value.dataset : def.value.dataset}${id ? '/' + encodeURIComponent(id) : ''}?${params}`;
}
const tagging = ref(false),
  tagSelection = ref<string[]>([]);
watch(result, () => {
  tagSelection.value = [];
});
const routeDefinition = useAsyncResource<Definition>('Unable to restore report');
watch(routeDefinition.error, (value) => {
  if (value) error.value = value;
});
async function restoreReport() {
  const params = new URLSearchParams(location.hash.split('?')[1] ?? '');
  reset(params.get('dataset') || 'identities');
  routeDefinition.invalidate();
  if (params.get('query')) {
    const restored = await routeDefinition.load(async () => {
      const definition = JSON.parse(params.get('query')!);
      return (await props.request<{ definition: Definition }>('reporting/validate', { definition }))
        .definition;
    });
    if (restored) def.value = restored;
  }
}
function reportRoute() {
  if (location.hash.split('?')[0] === '#reports') void restoreReport();
}
onMounted(async () => {
  window.addEventListener('hashchange', reportRoute);
  await action(async () => {
    catalog.value = await props.request<Catalog>('reporting/catalog');
    await refresh();
  });
  if (!active) return;
  await restoreReport();
});
onScopeDispose(() => {
  active = false;
  window.removeEventListener('hashchange', reportRoute);
});
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4 reports-page">
    <div class="d-flex flex-wrap align-items-center justify-content-between gap-3">
      <div>
        <WorkspaceHeading>Search &amp; reports</WorkspaceHeading>
        <p class="text-body-secondary">
          Explore connected identity and access data. Save a query to run it again whenever you need
          it.
        </p>
      </div>
      <div class="d-flex flex-wrap gap-2">
        <slot name="actions" />
        <AppButton :disabled="busy" @click="newSearch()" type="submit" label="New search" />
      </div>
    </div>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <template v-if="data">
      <TagSelection
        v-if="def.dataset === 'accounts' && result && !summary"
        v-model:active="tagging"
        v-model="tagSelection"
        :ids="result.items.flatMap((row) => (row.id ? [row.id] : []))"
        resource="accounts"
        :request="request"
        :disabled="busy || stale"
      />
      <div class="d-flex flex-wrap align-items-end gap-3 my-3">
        <label class="form-label d-flex flex-wrap align-items-center gap-2 mb-0"
          >Start from
          <select
            class="form-select w-auto mw-100"
            :value="def.dataset"
            :disabled="busy"
            @change="reset(($event.target as HTMLSelectElement).value)"
          >
            <option v-for="(d, key) in catalog" :value="key">{{ d.label }}</option>
          </select></label
        ><select
          class="form-select w-auto mw-100"
          aria-label="Starter template"
          :disabled="busy"
          @change="
            template(($event.target as HTMLSelectElement).value);
            ($event.target as HTMLSelectElement).value = '';
          "
        >
          <option value="">Start with a template…</option>
          <option value="pendingRequests">Pending access requests</option>
          <option value="pendingApprovals">Pending access approvals</option>
          <option value="inactive">Inactive identities with active accounts</option>
          <option value="unlinked">Unlinked accounts</option>
          <option value="role">Identities with a selected role</option>
          <option value="privileged">Observed privileged access</option>
          <option value="counts">Account counts by application</option></select
        ><AppButton
          :disabled="busy"
          @click="run()"
          type="submit"
          variant="primary"
          :label="busy ? 'Working…' : 'Run search'"
        />
      </div>
      <div>
        <div>
          <nav class="nav nav-tabs" aria-label="Report configuration">
            <button
              v-for="p in ['filters', 'columns', 'summarize', 'save', 'library']"
              :key="p"
              class="nav-link"
              :class="{ active: panel === p }"
              :aria-pressed="panel === p"
              @click="panel = panel === p ? '' : p"
            >
              {{
                p === 'save'
                  ? 'Save report'
                  : p === 'library'
                    ? 'Saved reports'
                    : p[0].toUpperCase() + p.slice(1)
              }}
            </button>
          </nav>
          <fieldset :disabled="busy" class="border rounded p-3 p-md-4 mb-4 bg-body" v-if="panel">
            <template v-if="panel === 'filters'">
              <AppButton
                v-if="!('children' in def.filter)"
                @click="def.filter = { kind: 'all', children: [def.filter] }"
                type="submit"
                label="Add more conditions"
              /><QueryFilter
                v-model="def.filter"
                :catalog="catalog"
                :request="request"
                :dataset="def.dataset"
              />
            </template>
            <template v-else-if="panel === 'columns'"
              ><label class="form-label d-flex flex-wrap align-items-center gap-2 mb-0"
                >Result detail
                <select
                  class="form-select w-auto mw-100"
                  :value="def.detail?.path ?? ''"
                  @change="changeDetail(($event.target as HTMLSelectElement).value)"
                >
                  <option value="">One row per starting record</option>
                  <option v-for="o in detailOptions" :value="o.key">{{ o.label }}</option>
                </select></label
              ><template v-if="def.detail && detailTarget"
                ><p class="text-body-secondary">
                  Starting-record filters choose parents. Detail rows show all linked records
                  matching the conditions below; parents without matches remain with blank detail
                  columns.
                </p>
                <details>
                  <summary>Filter detail rows</summary>
                  <QueryFilter
                    v-model="def.detail.filter"
                    :catalog="catalog"
                    :request="request"
                    :dataset="detailTarget"
                  /></details
              ></template>
              <ReportColumnsEditor v-model="def.columns" :fields="fields" @change="def.order = []"
            /></template>
            <template v-else-if="panel === 'summarize'"
              ><p class="text-body-secondary">
                Group records and calculate measures. Distinct starting records avoids counting an
                identity more than once when detail rows are expanded.
              </p>
              <div
                class="d-flex flex-wrap align-items-center gap-2 my-2"
                v-for="(group, i) in def.groups"
                :key="i"
              >
                <FormField
                  label="Group by"
                  label-class="form-label d-flex flex-wrap align-items-center gap-2 mb-0"
                  as="select"
                  class="form-select w-auto mw-100"
                  v-model="def.groups[i]"
                  @change="def.order = []"
                  ><option v-for="f in fields.filter((f) => !f.multi)" :value="f.key">
                    {{ f.label }}
                  </option></FormField
                ><AppButton
                  aria-label="Remove group"
                  @click="
                    def.groups.splice(i, 1);
                    def.order = [];
                  "
                  type="submit"
                  label="×"
                />
              </div>
              <AppButton
                :disabled="def.groups.length >= 3"
                @click="addGroup"
                type="submit"
                label="+ Group" />
              <div
                class="d-flex flex-wrap align-items-center gap-2 my-2"
                v-for="(m, i) in def.measures"
                :key="i"
              >
                <FormField
                  label="Measure"
                  label-class="form-label d-flex flex-wrap align-items-center gap-2 mb-0"
                  as="select"
                  class="form-select w-auto mw-100"
                  v-model="m.op"
                  @change="
                    m.field = numericFields[0]?.key;
                    def.order = [];
                  "
                  ><option value="distinct">Distinct starting records</option>
                  <option value="count">Row count</option>
                  <option v-for="op in ['sum', 'avg', 'min', 'max']" :value="op">
                    {{ op }}
                  </option></FormField
                ><select
                  class="form-select w-auto mw-100"
                  v-if="!['count', 'distinct'].includes(m.op)"
                  v-model="m.field"
                  aria-label="Numeric field"
                >
                  <option v-for="f in numericFields" :value="f.key">{{ f.label }}</option></select
                ><AppButton
                  aria-label="Remove measure"
                  @click="
                    def.measures.splice(i, 1);
                    def.order = [];
                  "
                  type="submit"
                  label="×"
                />
              </div>
              <div class="d-flex flex-wrap align-items-center gap-2 my-2">
                <AppButton
                  :disabled="def.measures.length >= 10"
                  @click="addMeasure"
                  type="submit"
                  label="+ Measure"
                /><AppButton
                  v-if="summary"
                  @click="
                    def.groups = [];
                    def.measures = [];
                    def.order = [];
                  "
                  type="submit"
                  label="Return to records"
                /></div
            ></template>
            <template v-else-if="panel === 'save'"
              ><h3 class="fs-6 mb-2">{{ selected?.name ?? 'Save this search' }}</h3>
              <div class="d-grid gap-3 my-3">
                <FormField
                  label="Name"
                  label-class="form-label mb-0"
                  v-model="name"
                  maxlength="120"
                  placeholder="Report name"
                /><FormField
                  label="Description"
                  label-class="form-label mb-0"
                  as="textarea"
                  v-model="description"
                  maxlength="2000"
                  rows="2"
                /><FormField
                  label="Visibility"
                  label-class="form-label d-flex flex-wrap align-items-center gap-2 mb-0"
                  as="select"
                  class="form-select w-auto mw-100"
                  v-model="visibility"
                  ><option value="private">Private · only me</option>
                  <option value="shared">Shared · tenant administrators</option></FormField
                >
              </div>
              <div class="d-flex flex-wrap align-items-center gap-2 my-2">
                <AppButton
                  :disabled="!name.trim()"
                  @click="save(!selected?.editable)"
                  type="submit"
                  variant="primary"
                  :label="selected?.editable ? 'Save changes' : 'Save report'"
                /><AppButton
                  v-if="selected"
                  :disabled="!name.trim()"
                  @click="save(true)"
                  type="submit"
                  label="Save a copy"
                /><AppButton
                  v-if="selected?.editable"
                  @click="deleting = true"
                  type="submit"
                  label="Delete report"
                />
              </div>
              <div v-if="deleting" class="alert alert-danger mt-3" role="alert">
                <p>Delete “{{ selected?.name }}”? This removes the saved definition.</p>
                <AppButton
                  @click="remove"
                  type="submit"
                  variant="danger"
                  label="Confirm delete"
                /><AppButton @click="deleting = false" type="submit" label="Cancel" /></div
            ></template>
            <template v-else-if="panel === 'library'"
              ><div class="d-flex flex-wrap align-items-center gap-2 my-2">
                <AppButton
                  :class="{ active: library === 'mine' }"
                  :aria-pressed="library === 'mine'"
                  @click="library = 'mine'"
                  type="submit"
                  label="My reports"
                /><AppButton
                  :class="{ active: library === 'shared' }"
                  :aria-pressed="library === 'shared'"
                  @click="library = 'shared'"
                  type="submit"
                  label="Shared reports"
                /><input
                  class="form-control"
                  v-model="search"
                  aria-label="Search saved reports"
                  placeholder="Find a report…"
                /><select
                  class="form-select w-auto mw-100"
                  v-model="datasetFilter"
                  aria-label="Filter reports by dataset"
                >
                  <option value="">All datasets</option>
                  <option v-for="(d, key) in catalog" :value="key">{{ d.label }}</option>
                </select>
              </div>
              <p v-if="!visibleReports.length" class="text-body-secondary">
                No saved reports match.
              </p>
              <div class="row row-cols-1 row-cols-lg-2 row-cols-xxl-3 g-3">
                <div v-for="r in visibleReports" :key="r.id" class="col">
                  <button
                    class="btn btn-light card d-flex flex-column gap-2 text-start p-3 h-100"
                    @click="open(r)"
                  >
                    <strong>{{ r.name }}</strong
                    ><span>{{ r.description || 'Saved search' }}</span
                    ><small>{{ r.visibility }} · {{ catalog[r.dataset ?? '']?.label }}</small>
                  </button>
                </div>
              </div></template
            >
          </fieldset>
        </div>
      </div>
      <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mt-3">
        <div>
          <h2 class="fs-5 mb-3">{{ selected?.name ?? 'Results' }}</h2>
          <p v-if="result" class="text-body-secondary">
            {{ result.unit }} · {{ result.total.toLocaleString() }} results ·
            {{ new Date(result.executedAt).toLocaleString() }}
          </p>
        </div>
        <div class="d-flex flex-wrap align-items-center gap-2 my-2">
          <label
            class="form-label d-flex flex-wrap align-items-center gap-2 mb-0"
            v-if="outputFields.length"
            >Sort
            <select
              class="form-select w-auto mw-100"
              :value="def.order[0]?.field ?? ''"
              @change="
                def.order = ($event.target as HTMLSelectElement).value
                  ? [{ field: ($event.target as HTMLSelectElement).value, direction: 'ASC' }]
                  : []
              "
            >
              <option value="">Default order</option>
              <option v-for="f in outputFields" :value="f.key">{{ f.label }}</option>
            </select></label
          ><select
            class="form-select w-auto mw-100"
            v-if="def.order.length"
            v-model="def.order[0].direction"
            aria-label="Sort direction"
          >
            <option value="ASC">Ascending</option>
            <option value="DESC">Descending</option></select
          ><AppButton :disabled="busy" @click="download" type="submit" label="Export CSV" />
        </div>
      </div>
      <p v-if="stale" class="alert alert-warning" role="status">
        The query has changed. Run search to update these results.
      </p>
      <p
        v-if="!result"
        class="border rounded bg-body-tertiary text-body-secondary text-center p-4 my-3"
      >
        Choose your filters, then run the search to explore your data.
      </p>
      <template v-else
        ><p
          v-if="!result.items.length"
          class="border rounded bg-body-tertiary text-body-secondary text-center p-4 my-3"
        >
          No matching records. Try broadening your filters.
        </p>
        <div v-else class="table-responsive border rounded mt-3">
          <table class="table table-hover align-top mb-0">
            <thead>
              <tr>
                <th v-if="tagging && def.dataset === 'accounts' && !summary">
                  <span class="visually-hidden">Select</span>
                </th>
                <th v-for="c in result.columns" :key="c.key">{{ c.label }}</th>
                <th v-if="summary">Details</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in result.items" :key="i">
                <td v-if="tagging && def.dataset === 'accounts' && !summary">
                  <input
                    v-model="tagSelection"
                    type="checkbox"
                    class="form-check-input"
                    :value="row.id"
                    :disabled="busy || stale"
                    :aria-label="`Select account ${row.values.username ?? row.id}`"
                  />
                </td>
                <td class="text-wrap text-break" v-for="c in result.columns" :key="c.key">
                  <AppButton
                    v-if="!summary && c.key.endsWith('.count') && Number(row.values[c.key]) > 0"
                    :disabled="stale || busy"
                    @click="showRelated(row, c.key)"
                    class="p-0 text-start"
                    type="submit"
                    variant="link"
                    :label="format(row.values[c.key])"
                  /><a
                    v-else-if="
                      !summary && !stale && def.dataset === 'accessRequests' && c.key === 'id'
                    "
                    :href="`#request-insight?id=${encodeURIComponent(String(row.id))}`"
                    >{{ format(row.values[c.key]) }}</a
                  ><a
                    v-else-if="
                      !summary &&
                      !stale &&
                      ['accounts', 'workgroups'].includes(def.dataset) &&
                      row.id &&
                      ['username', 'name', 'id'].includes(c.key)
                    "
                    :href="recordHash(row.id)"
                    >{{ format(row.values[c.key]) }}</a
                  ><span
                    v-else-if="
                      !summary &&
                      def.dataset === 'accounts' &&
                      c.key === 'identityName' &&
                      row.values[c.key] == null
                    "
                    class="badge text-bg-warning"
                    >Uncorrelated</span
                  ><span v-else-if="def.dataset === 'accounts' && c.key === 'manuallyCorrelated'">
                    <span v-if="row.values[c.key]" class="badge text-bg-info"
                      >Manually correlated</span
                    ><span v-else>—</span> </span
                  ><span v-else>{{ format(row.values[c.key]) }}</span>
                </td>
                <td class="text-wrap text-break" v-if="summary">
                  <AppButton
                    :disabled="stale || busy"
                    @click="drill(row)"
                    type="submit"
                    label="View records"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="d-flex flex-wrap align-items-center justify-content-end gap-3 my-3">
          <AppButton
            :disabled="busy || stale || result.offset === 0"
            @click="run(Math.max(0, result.offset - 25))"
            type="submit"
            label="Previous"
          /><span
            >{{ result.total ? result.offset + 1 : 0 }}–{{
              Math.min(result.offset + result.limit, result.total)
            }}
            of {{ result.total }}</span
          ><AppButton
            :disabled="busy || stale || result.offset + result.limit >= result.total"
            @click="run(result.offset + 25)"
            type="submit"
            label="Next"
          /></div
      ></template>
      <aside v-if="related" class="border rounded p-3 p-md-4 mb-4 bg-body">
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mt-3">
          <h3 class="fs-6 mb-2">{{ relatedTitle }}</h3>
          <AppButton @click="related = undefined" type="submit" label="Close" />
        </div>
        <div class="table-responsive border rounded mt-3">
          <table class="table table-hover align-top mb-0">
            <thead>
              <tr>
                <th v-for="c in related.columns">{{ c.label }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in related.items" :key="i">
                <td class="text-wrap text-break" v-for="c in related.columns">
                  {{ format(row.values[c.key]) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="d-flex flex-wrap align-items-center justify-content-end gap-3 my-3">
          <AppButton
            :disabled="busy || related.offset === 0"
            @click="relatedPage(related.offset - 25)"
            type="submit"
            label="Previous"
          /><span>{{ related.total }} linked records</span
          ><AppButton
            :disabled="busy || related.offset + 25 >= related.total"
            @click="relatedPage(related.offset + 25)"
            type="submit"
            label="Next"
          />
        </div>
      </aside>
    </template>
    <p v-else>Loading report fields…</p>
  </section>
</template>

<style scoped>
.report-field-list {
  max-height: 20rem;
}
</style>
