<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import StatusBadge from '../../../shared/components/StatusBadge.vue';
import { computed, onMounted, ref } from 'vue';
import type { Workflow } from '../workflow';
type Entry = {
  id: string;
  targetType: 'role' | 'authorization';
  name: string;
  description: string | null;
  application: string | null;
  workflowId: string | null;
  workflowName: string | null;
  requestable: boolean;
};
type Page = { items: Entry[]; nextCursor: string | null };
const props = defineProps<{
  request: ApiRequest;
  workflows: Workflow[];
}>();
const requestAction = ref('grant');
const search = ref(''),
  application = ref(''),
  type = ref('authorization'),
  availability = ref('all');
const applied = ref({
  action: 'grant',
  search: '',
  application: '',
  type: 'authorization',
  availability: 'all',
});
const page = ref<Page>({ items: [], nextCursor: null }),
  cursors = ref<string[]>(['']);
const selected = ref<string[]>([]),
  action = ref(''),
  loading = ref(false),
  saving = ref(false),
  error = ref(''),
  notice = ref('');
const activeWorkflows = computed(() => props.workflows.filter((item) => item.active));
const busy = computed(() => loading.value || saving.value);
const allSelected = computed(
  () => page.value.items.length > 0 && selected.value.length === page.value.items.length,
);
const filtersChanged = computed(
  () =>
    JSON.stringify(applied.value) !==
    JSON.stringify({
      action: requestAction.value,
      search: search.value.trim(),
      application: type.value === 'authorization' ? application.value.trim() : '',
      type: type.value,
      availability: availability.value,
    }),
);
const validAction = computed(
  () => action.value === 'hide' || activeWorkflows.value.some((item) => item.id === action.value),
);
async function load() {
  loading.value = true;
  error.value = '';
  selected.value = [];
  page.value = { items: [], nextCursor: null };
  try {
    const params = new URLSearchParams({
      ...applied.value,
      cursor: cursors.value[cursors.value.length - 1],
    });
    page.value = await props.request<Page>(`access-request-admin/bindings?${params}`);
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to load catalog items.';
  } finally {
    loading.value = false;
  }
}
async function searchCatalog() {
  applied.value = {
    action: requestAction.value,
    search: search.value.trim(),
    application: type.value === 'authorization' ? application.value.trim() : '',
    type: type.value,
    availability: availability.value,
  };
  cursors.value = [''];
  notice.value = '';
  await load();
}
async function clearFilters() {
  search.value = '';
  application.value = '';
  availability.value = 'all';
  await searchCatalog();
}
async function next() {
  if (page.value.nextCursor) {
    cursors.value.push(page.value.nextCursor);
    await load();
  }
}
async function previous() {
  if (cursors.value.length > 1) {
    cursors.value.pop();
    await load();
  }
}
function selectPage() {
  selected.value = allSelected.value ? [] : page.value.items.map((item) => item.id);
}
async function apply() {
  if (!selected.value.length || !validAction.value || filtersChanged.value) return;
  saving.value = true;
  error.value = '';
  notice.value = '';
  const count = selected.value.length,
    workflow = activeWorkflows.value.find((item) => item.id === action.value);
  try {
    await props.request(
      'access-request-admin/bindings',
      {
        action: applied.value.action,
        bindings: page.value.items
          .filter((item) => selected.value.includes(item.id))
          .map((item) => ({
            targetType: item.targetType,
            targetId: item.id,
            workflowId: action.value === 'hide' ? null : action.value,
          })),
      },
      'POST',
    );
    notice.value =
      action.value === 'hide'
        ? `${count} item${count === 1 ? '' : 's'} made not requestable.`
        : `${count} item${count === 1 ? '' : 's'} made requestable with “${workflow?.name}”.`;
    action.value = '';
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to update selected items.';
  } finally {
    saving.value = false;
  }
}
onMounted(load);
</script>

<template>
  <section class="card my-3">
    <div class="p-3 border-bottom">
      <h2 class="fs-5 mb-3">Grant and removal policies</h2>
      <p>
        Find roles or application entitlements, select the items to change, then choose their
        approval workflow. Grant and removal workflows are configured independently.
      </p>
    </div>
    <div class="p-3 p-md-4">
      <form @submit.prevent="searchCatalog">
        <fieldset :disabled="busy" class="row g-3 border-0 p-0">
          <FormField
            label="Request action"
            label-class="col-md-6 col-xl-4 form-label d-flex flex-column gap-1 mb-0"
            as="select"
            v-model="requestAction"
            ><option value="grant">Grant access</option>
            <option value="remove">Remove access</option></FormField
          >
          <FormField
            label="Item type"
            label-class="col-md-6 col-xl-4 form-label d-flex flex-column gap-1 mb-0"
            as="select"
            v-model="type"
            ><option value="authorization">Application entitlements</option>
            <option value="role">Roles</option></FormField
          >
          <FormField
            label="Name starts with"
            label-class="col-md-6 col-xl-4 form-label d-flex flex-column gap-1 mb-0"
            v-model="search"
            type="search"
            maxlength="200"
            placeholder="Enter the beginning of a name"
          />
          <label
            class="col-md-6 col-xl-4 form-label d-flex flex-column gap-1 mb-0"
            v-if="type === 'authorization'"
            >Application name starts with<input
              class="form-control"
              v-model="application"
              type="search"
              maxlength="200"
              placeholder="All applications"
          /></label>
          <FormField
            label="Availability"
            label-class="col-md-6 col-xl-4 form-label d-flex flex-column gap-1 mb-0"
            as="select"
            v-model="availability"
            ><option value="all">All items</option>
            <option value="requestable">Requestable</option>
            <option value="not-requestable">Not requestable</option>
            <option value="inactive-workflow">Inactive workflow</option></FormField
          >
          <div class="col-12 d-flex flex-wrap align-items-end gap-2">
            <AppButton type="submit" variant="primary" label="Search catalog" /><AppButton
              @click="clearFilters"
              label="Clear filters"
            />
          </div>
        </fieldset>
      </form>
      <p v-if="filtersChanged" class="text-body-secondary my-3" role="status">
        Filters changed. Search catalog to update the results.
      </p>
      <p v-if="!activeWorkflows.length" class="text-body-secondary my-3">
        Create an active workflow in the Workflows tab to make items requestable.
      </p>
      <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
      <div v-if="error" class="alert alert-danger" role="alert">
        {{ error }}
        <AppButton :disabled="busy" @click="load" label="Reload results" />
      </div>
      <p v-if="loading" role="status">Loading catalog items…</p>
      <template v-else-if="!error || page.items.length">
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mt-4 mb-3">
          <strong>{{ page.items.length }} items on this page</strong
          ><span>Sorted by name · Up to 50 per page</span>
        </div>
        <fieldset
          v-if="page.items.length"
          class="d-flex flex-column flex-lg-row align-items-lg-end gap-3 border rounded p-3 mb-3 bg-body-tertiary"
          :disabled="busy || filtersChanged"
        >
          <div class="flex-grow-1">
            <strong>{{ selected.length }} selected</strong
            ><small class="d-block text-body-secondary mt-1"
              >Selection is limited to this page and clears when you browse or search.</small
            >
          </div>
          <FormField
            label="Change availability"
            label-class="flex-grow-1 form-label d-flex flex-column gap-1 mb-0"
            as="select"
            v-model="action"
            ><option value="" disabled>Choose an action…</option>
            <option value="hide">Make not requestable</option>
            <optgroup label="Make requestable with workflow">
              <option v-for="workflow in activeWorkflows" :key="workflow.id" :value="workflow.id">
                {{ workflow.name }}
              </option>
            </optgroup></FormField
          >
          <AppButton
            :disabled="!selected.length || !validAction"
            @click="apply"
            class="flex-shrink-0"
            variant="primary"
            :label="saving ? 'Saving…' : `Apply to ${selected.length} selected`"
          />
        </fieldset>
        <div v-if="page.items.length" class="table-responsive" :aria-busy="busy">
          <table class="table table-hover align-middle">
            <thead>
              <tr>
                <th class="text-center">
                  <input
                    class="form-check-input"
                    type="checkbox"
                    aria-label="Select all items on this page"
                    :checked="allSelected"
                    :indeterminate="selected.length > 0 && !allSelected"
                    :disabled="busy || filtersChanged"
                    @change="selectPage"
                  />
                </th>
                <th scope="col">{{ applied.type === 'role' ? 'Role' : 'Entitlement' }}</th>
                <th v-if="applied.type === 'authorization'" scope="col">Application</th>
                <th scope="col">Availability</th>
                <th scope="col">Approval workflow</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in page.items"
                :key="item.id"
                :class="{ 'table-active': selected.includes(item.id) }"
              >
                <td class="text-center">
                  <input
                    class="form-check-input"
                    type="checkbox"
                    :id="`catalog-item-${item.id}`"
                    v-model="selected"
                    :value="item.id"
                    :aria-label="`Select ${item.name}${item.application ? ` in ${item.application}` : ''}`"
                    :disabled="busy || filtersChanged"
                  />
                </td>
                <td>
                  <label class="fw-semibold mb-0" :for="`catalog-item-${item.id}`">{{
                    item.name
                  }}</label>
                  <details v-if="item.description" class="small text-body-secondary mt-1">
                    <summary>Description</summary>
                    <p class="text-break mb-0">{{ item.description }}</p>
                  </details>
                </td>
                <td v-if="applied.type === 'authorization'">{{ item.application }}</td>
                <td>
                  <StatusBadge :status="item.requestable ? 'Requestable' : 'Not requestable'" />
                </td>
                <td>
                  {{ item.workflowName || 'No workflow assigned'
                  }}<small
                    v-if="item.workflowId && !item.requestable"
                    class="d-block text-warning-emphasis mt-1"
                    >Workflow inactive — choose an active workflow to enable requests.</small
                  >
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else class="p-4 text-center text-body-secondary">
          <h3 class="fs-6 mb-2">No matching items</h3>
          <p>
            Try a shorter name prefix or a different availability filter. Inactive roles and
            entitlements are excluded.
          </p>
        </div>
        <nav
          class="d-flex flex-wrap align-items-center justify-content-end gap-3 mt-3"
          aria-label="Catalog pages"
        >
          <AppButton
            :disabled="busy || filtersChanged || cursors.length === 1"
            @click="previous"
            label="Previous"
          /><span>Page {{ cursors.length }}</span
          ><AppButton
            :disabled="busy || filtersChanged || !page.nextCursor"
            @click="next"
            label="Next"
          />
        </nav>
      </template>
    </div>
  </section>
</template>
