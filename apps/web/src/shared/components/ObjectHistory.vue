<script setup lang="ts">
import WorkspaceHeading from './WorkspaceHeading.vue';
import AppButton from './AppButton.vue';
import { computed, onMounted, ref } from 'vue';
import AppDialog from './AppDialog.vue';
import { historyTypeLabel, historyActionLabel, historyFieldLabel } from '../history-presentation';
const props = defineProps<{
  embedded?: boolean;
  objectType?: string;
  subjectId?: string;
  subjectLabel?: string;
  request: <T>(path: string, body?: unknown, method?: string) => Promise<T>;
}>();
const initial = new URLSearchParams(location.hash.split('?')[1] ?? '');
const type = ref(props.objectType ?? initial.get('type') ?? '');
const objectId = ref(props.subjectId ?? initial.get('objectId') ?? '');
const related = ref(props.embedded || initial.get('related') === 'true');
const search = ref('');
const types = ref<{ name: string }[]>([]);
const objects = ref<{ id: string; label: string; deleted: boolean }[]>([]);
const objectCursor = ref<string | null>(null);
type Entry = {
  sequence: string;
  type: string;
  objectId: string;
  operation: string;
  label?: string;
  recordedAt: string;
  inherited?: boolean;
  actor: string;
  actorLabel?: string;
  changedFields?: string[];
  reason?: string;
  impersonatorId: string | null;
  requestId: string | null;
  changeSet: string;
};
const entries = ref<Entry[]>([]);
const cursor = ref<string | null>(null);
const busy = ref(false);
const error = ref('');
const revision = ref<any>(null);
const detailOpen = ref(false);
const selectedSequence = ref('');
const selectedEntry = computed(() =>
  entries.value.find((e) => e.sequence === selectedSequence.value),
);
const detailLabel = computed(() =>
  selectedEntry.value ? entryLabel(selectedEntry.value) : 'Change details',
);
const compare = ref('');
const at = ref('');
const state = ref<any>(null);
const selectedLabel = computed(
  () =>
    props.subjectLabel ??
    objects.value.find((o) => o.id === objectId.value)?.label ??
    objectId.value,
);
const comparable = computed(() =>
  entries.value.filter(
    (e) =>
      e.objectId === selectedEntry.value?.objectId &&
      e.type === selectedEntry.value?.type &&
      e.sequence !== selectedSequence.value,
  ),
);
const entryLabel = (entry: Entry) =>
  entry.label ||
  objects.value.find((o) => o.id === entry.objectId)?.label ||
  historyTypeLabel(entry.type);
const actionClass = (operation: string) =>
  operation === 'INSERT'
    ? 'text-bg-success'
    : operation === 'DELETE'
      ? 'text-bg-danger'
      : 'text-bg-primary';
const dateLabel = (date: string) =>
  new Date(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const timeLabel = (date: string) =>
  new Date(date).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
const changeKind = (change: { beforePresent: boolean; afterPresent: boolean }) =>
  !change.beforePresent ? 'Added' : !change.afterPresent ? 'Removed' : 'Changed';
const value = (v: unknown, present = true) =>
  !present
    ? '(not set)'
    : v === null
      ? 'Empty'
      : v === ''
        ? '(empty text)'
        : typeof v === 'object'
          ? JSON.stringify(v, null, 2)
          : String(v);
async function perform(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await work();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}
function params() {
  const p = new URLSearchParams();
  if (type.value) p.set('type', type.value);
  if (objectId.value) p.set('objectId', objectId.value);
  if (related.value) p.set('related', 'true');
  return p;
}
async function loadEvents(more = false) {
  const p = params();
  if (more && cursor.value) p.set('before', cursor.value);
  const result = await props.request<{ items: Entry[]; nextCursor: string | null }>(
    `history/events?${p}`,
  );
  entries.value = more ? [...entries.value, ...result.items] : result.items;
  cursor.value = result.nextCursor;
}
async function loadObjects(more = false) {
  if (!type.value) {
    objects.value = [];
    objectCursor.value = null;
    return;
  }
  const p = new URLSearchParams({ type: type.value, search: search.value });
  if (more && objectCursor.value) p.set('after', objectCursor.value);
  const result = await props.request<{ items: typeof objects.value; nextCursor: string | null }>(
    `history/objects?${p}`,
  );
  objects.value = more ? [...objects.value, ...result.items] : result.items;
  objectCursor.value = result.nextCursor;
}
async function filter(typeChanged = false) {
  await perform(async () => {
    if (typeChanged) {
      objectId.value = '';
      search.value = '';
      await loadObjects();
    }
    revision.value = null;
    state.value = null;
    compare.value = '';
    if (!props.embedded) history.replaceState(null, '', `${location.pathname}#history?${params()}`);
    await loadEvents();
  });
}
async function inspect(sequence: string) {
  await perform(async () => {
    selectedSequence.value = sequence;
    detailOpen.value = true;
    revision.value = null;
    revision.value = await props.request(
      `history/revisions/${sequence}${compare.value ? '?compare=' + compare.value : ''}`,
    );
  });
}
async function inspectState() {
  await perform(async () => {
    const p = params();
    p.set('at', new Date(at.value).toISOString());
    state.value = await props.request(`history/state?${p}`);
  });
}
onMounted(() =>
  perform(async () => {
    if (!props.embedded) {
      types.value = await props.request('history/types');
      await loadObjects();
    }
    await loadEvents();
  }),
);
</script>
<template>
  <section :class="{ 'container-fluid px-3 px-lg-4 py-4': !embedded }">
    <h2 v-if="embedded" class="h5">History for {{ selectedLabel }}</h2>
    <WorkspaceHeading v-else>Object history</WorkspaceHeading>
    <p v-if="embedded" class="text-muted">
      Trace profile, account, access, approval and provisioning changes linked to this identity.
      Select View change for the before and after values.
    </p>
    <p v-else class="text-body-secondary mb-4">
      Browse changes to identities, access, applications and configuration, including deleted
      objects.
    </p>
    <div v-if="error && !detailOpen" class="alert alert-danger" role="alert">{{ error }}</div>
    <fieldset :disabled="busy" class="border rounded p-3 p-lg-4 mb-4">
      <legend class="float-none w-auto fs-6 px-2">
        {{ embedded ? 'Timeline options' : 'Find history' }}
      </legend>
      <div v-if="!embedded" class="row g-4">
        <label class="col-md-4"
          >Object type<select v-model="type" class="form-select mt-2" @change="filter(true)">
            <option value="">All types</option>
            <option v-for="t in types" :key="t.name" :value="t.name">
              {{ historyTypeLabel(t.name) }}
            </option>
          </select></label
        >
        <div v-if="type" class="col-md-4">
          <label for="history-search" class="mb-2">Find object by name prefix</label>
          <div class="input-group">
            <input
              id="history-search"
              v-model="search"
              class="form-control"
              @keyup.enter="perform(() => loadObjects())"
            /><AppButton @click="perform(() => loadObjects())" type="submit" label="Search" />
          </div>
        </div>
        <label v-if="type" class="col-md-4"
          >Object<select v-model="objectId" class="form-select mt-2" @change="filter()">
            <option value="">All objects</option>
            <option v-if="objectId && !objects.some((o) => o.id === objectId)" :value="objectId">
              {{ objectId }}
            </option>
            <option v-for="o in objects" :key="o.id" :value="o.id">
              {{ o.label }}{{ o.deleted ? ' (deleted)' : '' }}
            </option>
          </select></label
        >
      </div>
      <AppButton
        v-if="objectCursor"
        @click="perform(() => loadObjects(true))"
        type="submit"
        variant="link"
        label="Load more objects"
      />
      <label v-if="objectId" class="form-check mt-4"
        ><input v-model="related" class="form-check-input" type="checkbox" @change="filter()" />{{
          embedded ? 'Include related accounts and governance changes' : 'Include related changes'
        }}</label
      >
      <AppButton @click="filter()" class="btn-sm mt-4" type="submit" label="Refresh" />
    </fieldset>
    <details v-if="objectId" class="mb-4">
      <summary class="text-body-secondary">Look up state at a specific time</summary>
      <form class="d-flex flex-wrap align-items-end gap-2 mt-3" @submit.prevent="inspectState">
        <label
          >View {{ selectedLabel }} as recorded by<input
            v-model="at"
            type="datetime-local"
            step="1"
            required
            class="form-control"
        /></label>
        <AppButton
          :disabled="busy || !at"
          type="submit"
          variant="outline-primary"
          label="View state"
        />
      </form>
      <div v-if="state" class="card card-body mb-3">
        <p v-if="state.unknown">No recorded state is available at this time.</p>
        <p v-else-if="state.operation === 'DELETE'">The object was deleted at this time.</p>
        <template v-else
          ><h2 class="h6">Recorded state</h2>
          <pre>{{ value(state.snapshot) }}</pre>
        </template>
        <small class="text-muted"
          >Recorded time describes when Limosa Identitybox captured a change. It does not establish
          when an external change took effect or a transaction committed.</small
        >
      </div>
    </details>
    <div class="card overflow-hidden">
      <div class="card-header bg-body d-flex justify-content-between align-items-center gap-3 p-4">
        <div>
          <h2 class="h6 mb-1">Recorded changes</h2>
          <small class="text-body-secondary"
            >Most recent first · Select a change to compare values</small
          >
        </div>
        <span class="badge text-bg-light">{{ entries.length }} loaded</span>
      </div>
      <div class="table-responsive" :aria-busy="busy">
        <table class="table table-hover align-middle mb-0 history-list">
          <thead>
            <tr>
              <th scope="col">Object</th>
              <th scope="col">Change</th>
              <th scope="col">What changed</th>
              <th scope="col">Changed by</th>
              <th scope="col">Recorded</th>
              <th scope="col"><span class="visually-hidden">Details</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="e in entries" :key="e.sequence">
              <td>
                <span class="d-block fw-semibold mb-1">{{ entryLabel(e) }}</span>
                <small class="d-block text-body-secondary">{{ historyTypeLabel(e.type) }}</small>
              </td>
              <td class="text-nowrap">
                <span class="badge history-action" :class="actionClass(e.operation)">{{
                  historyActionLabel(e.type, e.operation)
                }}</span>
              </td>
              <td>
                <div v-if="e.changedFields?.length" class="d-flex flex-wrap gap-1">
                  <span
                    v-for="field in e.changedFields.slice(0, 3)"
                    :key="field"
                    class="badge text-body-secondary bg-body-tertiary border fw-normal"
                    >{{ historyFieldLabel(field) }}</span
                  >
                  <span v-if="e.changedFields.length > 3" class="small text-body-secondary"
                    >+{{ e.changedFields.length - 3 }} more</span
                  >
                </div>
                <span v-else class="small text-body-secondary">{{
                  e.operation === 'INSERT'
                    ? 'New record'
                    : e.operation === 'DELETE'
                      ? 'Record removed'
                      : 'View field comparison'
                }}</span>
                <small v-if="e.reason" class="d-block mt-1 history-reason" :title="e.reason"
                  >Recorded reason: {{ e.reason }}</small
                >
              </td>
              <td>
                <span v-if="e.inherited" class="badge text-bg-secondary me-1">Source history</span
                ><span class="small">{{ e.actorLabel || e.actor || 'Not recorded' }}</span>
                <small v-if="e.impersonatorId" class="d-block text-body-secondary"
                  >Via impersonation</small
                >
              </td>
              <td class="text-nowrap">
                <time :datetime="e.recordedAt"
                  ><span class="d-block small">{{ dateLabel(e.recordedAt) }}</span
                  ><small class="text-body-secondary">{{ timeLabel(e.recordedAt) }}</small></time
                >
              </td>
              <td class="text-end">
                <AppButton
                  :disabled="busy"
                  :aria-label="'View change to ' + entryLabel(e)"
                  @click="
                    compare = '';
                    inspect(e.sequence);
                  "
                  class="btn-sm text-nowrap"
                  type="submit"
                  variant="outline-primary"
                  label="View change"
                />
              </td>
            </tr>
            <tr v-if="!entries.length">
              <td colspan="6">
                {{
                  busy
                    ? 'Loading…'
                    : 'No recorded changes in this view. History is available from when recording was enabled.'
                }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    <p
      v-if="busy && entries.length && !detailOpen"
      class="small text-body-secondary mt-2"
      role="status"
    >
      Loading changes…
    </p>
    <AppButton
      v-if="cursor"
      :disabled="busy"
      @click="perform(() => loadEvents(true))"
      class="mt-3"
      type="submit"
      label="Older changes"
    />
    <AppDialog :open="detailOpen" :title="detailLabel" size="large" @close="detailOpen = false">
      <section aria-label="Change details">
        <div v-if="selectedEntry" class="mb-4">
          <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
            <span class="badge" :class="actionClass(selectedEntry.operation)">{{
              historyActionLabel(selectedEntry.type, selectedEntry.operation)
            }}</span>
            <span class="text-body-secondary small">{{
              historyTypeLabel(selectedEntry.type)
            }}</span>
          </div>
          <dl class="row small mb-0">
            <dt class="col-sm-3">Changed by</dt>
            <dd class="col-sm-9">
              {{ selectedEntry.actorLabel || selectedEntry.actor || 'Not recorded' }}
            </dd>
            <dt class="col-sm-3">Recorded</dt>
            <dd class="col-sm-9">{{ new Date(selectedEntry.recordedAt).toLocaleString() }}</dd>
            <template v-if="selectedEntry.impersonatorId"
              ><dt class="col-sm-3">Impersonated by</dt>
              <dd class="col-sm-9 text-break">{{ selectedEntry.impersonatorId }}</dd></template
            >
            <template v-if="selectedEntry.reason"
              ><dt class="col-sm-3">Recorded reason</dt>
              <dd class="col-sm-9">{{ selectedEntry.reason }}</dd></template
            >
          </dl>
        </div>
        <label v-if="comparable.length" class="d-block mb-3"
          >Compare with
          <select
            v-model="compare"
            class="form-select"
            :disabled="busy"
            @change="inspect(selectedSequence)"
          >
            <option value="">Previous revision</option>
            <option v-for="e in comparable" :key="e.sequence" :value="e.sequence">
              {{ new Date(e.recordedAt).toLocaleString() }} · Revision {{ e.sequence }}
            </option>
          </select>
        </label>
        <div v-if="error" class="alert alert-danger" role="alert">
          {{ error }}
          <AppButton
            :disabled="busy"
            @click="inspect(selectedSequence)"
            class="btn-sm"
            type="submit"
            variant="outline-danger"
            label="Retry"
          />
        </div>
        <p v-if="busy" class="text-body-secondary" role="status">Loading comparison…</p>
        <template v-else-if="revision">
          <div class="d-flex justify-content-between align-items-center mb-2">
            <h3 class="h6 mb-0">What changed</h3>
            <span class="small text-body-secondary">{{ revision.changes.length }} fields</span>
          </div>
          <p class="small text-body-secondary">
            {{
              compare
                ? 'Before shows the selected comparison revision. After shows this change.'
                : 'Before shows the previous recorded revision. After shows this change.'
            }}
          </p>
          <div
            v-if="selectedEntry?.operation === 'DELETE' && !compare"
            class="alert alert-light border small"
          >
            This record was deleted. Before shows its last recorded values.
          </div>
          <div v-if="revision.changes.length" class="history-diff border rounded overflow-hidden">
            <div class="history-diff-heading bg-body-tertiary small fw-semibold" aria-hidden="true">
              <span>Field</span><span>Before</span><span>After</span>
            </div>
            <div v-for="change in revision.changes" :key="change.field" class="history-diff-row">
              <div class="history-diff-field">
                <span class="fw-semibold">{{ historyFieldLabel(change.field) }}</span
                ><small class="d-block text-body-secondary">{{ changeKind(change) }}</small
                ><small
                  v-if="change.field !== historyFieldLabel(change.field)"
                  class="d-block text-body-secondary text-break"
                  >{{ change.field }}</small
                >
              </div>
              <div class="history-diff-before">
                <span class="small text-body-secondary d-block mb-1">Before</span>
                <pre
                  :class="{
                    'text-body-secondary fst-italic':
                      !change.beforePresent || change.before === null,
                  }"
                  >{{ value(change.before, change.beforePresent) }}</pre
                >
              </div>
              <div class="history-diff-after">
                <span class="small text-body-secondary d-block mb-1">After</span>
                <pre
                  :class="{
                    'text-body-secondary fst-italic': !change.afterPresent || change.after === null,
                  }"
                  >{{ value(change.after, change.afterPresent) }}</pre
                >
              </div>
            </div>
          </div>
          <p v-else class="text-body-secondary">
            No visible field differences. Metadata may have changed; protected values are not
            retained in history.
          </p>
          <p class="small text-body-secondary mt-2">
            (not set) means the field is absent. Empty means a recorded null value. (empty text)
            means a blank string.
          </p>
          <details class="border-top pt-3 mt-4">
            <summary class="small">Technical details</summary>
            <dl class="small mt-3">
              <dt>Revision</dt>
              <dd>{{ revision.sequence }}</dd>
              <dt>Object ID</dt>
              <dd class="text-break">{{ revision.entity_id }}</dd>
              <dt>Actor ID</dt>
              <dd class="text-break">{{ revision.actor }}</dd>
              <dt>Change set {{ revision.transaction_id }}</dt>
              <dd>Changes recorded in the same transaction share this identifier.</dd>
              <template v-if="revision.request_id"
                ><dt>Request or job</dt>
                <dd class="text-break">{{ revision.request_id }}</dd></template
              >
            </dl>
            <details>
              <summary class="small">Full recorded state</summary>
              <pre class="bg-body-tertiary rounded p-3 mt-2">{{ value(revision.snapshot) }}</pre>
            </details>
          </details>
        </template>
      </section>
      <template #footer
        ><AppButton @click="detailOpen = false" type="submit" label="Close"
      /></template>
    </AppDialog>
  </section>
</template>
<style scoped>
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 28rem;
  overflow: auto;
  margin: 0;
}
td,
th {
  max-width: 28rem;
  overflow-wrap: anywhere;
}

.history-list th,
.history-list td {
  padding: 1.25rem 1.5rem;
}
.history-list thead th {
  font-size: 0.75rem;
  color: var(--bs-secondary-color);
  font-weight: 600;
  background: var(--bs-tertiary-bg);
}
.history-action {
  min-width: 6rem;
}
.history-reason {
  max-width: 24rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.history-diff-heading,
.history-diff-row {
  display: grid;
  grid-template-columns: 1fr 1.5fr 1.5fr;
}
.history-diff-heading > span,
.history-diff-row > div {
  padding: 0.85rem;
  min-width: 0;
}
.history-diff-row {
  border-top: 1px solid var(--bs-border-color);
}
.history-diff-before {
  background: rgba(var(--bs-danger-rgb), 0.04);
}
.history-diff-after {
  background: rgba(var(--bs-success-rgb), 0.06);
}
@media (max-width: 575px) {
  .history-diff-heading {
    display: none;
  }
  .history-diff-row {
    grid-template-columns: 1fr 1fr;
  }
  .history-diff-field {
    grid-column: 1 / -1;
  }
}
</style>
