<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import HistoryLink from '../../../shared/components/HistoryLink.vue';
import type { ApiRequest, Page } from '../../../shared/api/api-client';

import {
  objectTypes,
  entitlementAcceptsAccount,
  type ApplicationObjectType,
} from '../../../../../api/src/contracts/application-object-types';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { usePagedQuery } from '../../../shared/composables/use-paged-query';
import { directoryHash } from '../../../shared/directory-query';
import { useDirectoryRoute } from '../../../shared/composables/use-directory-route';
import { useMutation } from '../../../shared/composables/use-mutation';
import WorkflowBindings from '../../access-requests/components/WorkflowBindings.vue';
import OwnerSelector from '../../../shared/components/OwnerSelector.vue';
type Member = { id: string; username: string; status: string; kind: string; externalId: string };
type Entitlement = {
  id: string;
  name: string;
  kind: string;
  status: string;
  version: number;
  ownerIdentityId: string | null;
  ownerWorkgroupId: string | null;
  privileged: boolean;
  provisioningAccountType?: string | null;
  description: string | null;
  externalId: string;
  attributes: Record<string, unknown>;
  applicationId: string;
  application: { id: string; name: string } | null;
  memberCount: number;
};
const props = defineProps<{
  request: ApiRequest;
}>();
const ownerIdentityId = ref(''),
  ownerWorkgroupId = ref(''),
  notice = ref('');
const selectedId = ref('');
const applicationId = ref(''),
  search = ref(''),
  offset = ref(0);
const applications = ref<{ id: string; name: string }[]>([]);
const optionsError = ref('');
const query = usePagedQuery<Entitlement>({
  limit: 25,
  errorMessage: 'Unable to load entitlements',
  fetch: (page) => {
    const params = new URLSearchParams({ offset: String(page) });
    if (selectedId.value) params.set('id', selectedId.value);
    else
      for (const [key, value] of Object.entries(directory.filters()))
        if (value) params.set(key, value);
    return props.request(`applications/entitlements?${params}`);
  },
  onPage: (page) => directory.sync(page.offset),
});
const { items, total, busy, error } = query;
const load = (page = selectedId.value ? 0 : offset.value) => query.load(page);
const directory = useDirectoryRoute(
  'entitlements',
  { applicationId, search },
  {
    selectedId,
    offset,
    load,
    cancel: query.cancel,
    schedule: query.schedule,
  },
);
const { open, filters } = directory;
const mutation = useMutation('Unable to save entitlement', error);
const { busy: saving } = mutation;
async function loadOptions() {
  try {
    applications.value = (
      await props.request<{ applications: { id: string; name: string }[] }>('identities/options')
    ).applications;
    optionsError.value = '';
  } catch {
    optionsError.value = 'Unable to load application filters.';
  }
}

const selected = computed(() => items.value.find((item) => item.id === selectedId.value));
const accountTypes = ref<ApplicationObjectType[]>([]);
const multipleAccountTypes = ref(false);
const provisioningAccountType = ref<string | null>(null);
const accountTypeError = ref('');
let accountTypeRequest = 0;
watch(
  () => selected.value,
  async (item) => {
    const current = ++accountTypeRequest;
    accountTypes.value = [];
    multipleAccountTypes.value = false;
    accountTypeError.value = '';
    provisioningAccountType.value = item?.provisioningAccountType ?? null;
    if (!item) return;
    try {
      const app = await props.request<{ connectorConfig: Parameters<typeof objectTypes>[0] }>(
        `applications/${item.applicationId}`,
      );
      if (current === accountTypeRequest) {
        multipleAccountTypes.value = objectTypes(app.connectorConfig).accounts.length > 1;
        accountTypes.value = objectTypes(app.connectorConfig).accounts.filter((type) =>
          entitlementAcceptsAccount(app.connectorConfig, item.kind, type.key),
        );
      }
    } catch {
      if (current === accountTypeRequest) accountTypeError.value = 'Unable to load account types.';
    }
  },
);
async function saveAccountType() {
  const item = selected.value;
  if (!item) return;
  notice.value = '';
  await mutation.run(async () => {
    await props.request(
      `applications/entitlements/${item.id}`,
      { provisioningAccountType: provisioningAccountType.value, version: item.version },
      'PUT',
    );
    await load();
    notice.value = 'Provisioning account type saved.';
  });
}

const memberSearch = ref('');
const memberQuery = usePagedQuery<Member>({
  limit: 50,
  errorMessage: 'Unable to load members',
  fetch: (offset) =>
    props.request(
      `applications/entitlements/${encodeURIComponent(selectedId.value)}/members?${new URLSearchParams({ offset: String(offset), search: memberSearch.value.trim() })}`,
    ),
});
const {
  items: members,
  total: memberTotal,
  offset: memberOffset,
  busy: membersBusy,
  error: membersError,
  load: loadMembers,
} = memberQuery;
watch(selectedId, () => {
  memberQuery.cancel();
  memberSearch.value = '';
  memberOffset.value = 0;
  memberTotal.value = 0;
  members.value = [];
  if (selectedId.value) void loadMembers(0);
});
watch(memberSearch, () => {
  members.value = [];
  membersError.value = '';
  if (selectedId.value) memberQuery.schedule(0, 300);
});
async function saveOwner() {
  const item = selected.value;
  if (!item) return;
  notice.value = '';
  await mutation.run(async () => {
    await props.request(
      `applications/entitlements/${item.id}`,
      {
        ownerIdentityId: ownerIdentityId.value || null,
        ownerWorkgroupId: ownerWorkgroupId.value || null,
        version: item.version,
      },
      'PUT',
    );
    await load();
    notice.value = 'Entitlement owner saved.';
  });
}
onMounted(() => void loadOptions());
watch(selected, (item) => {
  ownerIdentityId.value = item?.ownerIdentityId ?? '';
  ownerWorkgroupId.value = item?.ownerWorkgroupId ?? '';
  notice.value = '';
});
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4 entitlements-page">
    <template v-if="!selectedId"
      ><WorkspaceHeading>Entitlements</WorkspaceHeading>
      <p class="text-body-secondary mb-4">
        Browse authorizations collected from your connected applications.
      </p></template
    >
    <AppButton v-else @click="open()" type="submit" label="← Back to entitlements" />
    <p v-if="error" class="alert alert-danger" role="alert">
      {{ error }} <AppButton @click="load()" type="submit" label="Retry" />
    </p>
    <p v-if="applicationId && !selectedId">
      <a :href="`#applications/${applicationId}`">← Application details</a>
    </p>
    <div
      v-if="!selectedId"
      class="card p-3 mb-3 d-flex flex-column flex-lg-row align-items-lg-end gap-3"
    >
      <FormField
        label="Search entitlements"
        label-class="form-label flex-grow-1 mb-0"
        type="search"
        v-model="search"
        maxlength="200"
        placeholder="Name or external ID"
      />
      <FormField
        label="Application"
        label-class="form-label flex-grow-1 mb-0"
        as="select"
        v-model="applicationId"
        ><option value="">All applications</option>
        <option v-for="app in applications" :key="app.id" :value="app.id">
          {{ app.name }}
        </option></FormField
      >
      <AppButton
        v-if="search || applicationId"
        @click="
          search = '';
          applicationId = '';
        "
        type="submit"
        label="Clear filters"
      />
      <p v-if="optionsError" class="alert alert-danger" role="alert">
        {{ optionsError }}
        <AppButton @click="loadOptions" type="submit" label="Retry filters" />
      </p>
    </div>
    <p v-if="busy" role="status">Loading entitlements…</p>
    <template v-else-if="!error">
      <section v-if="!selectedId" class="card">
        <div class="p-3 border-bottom">
          <h2 class="fs-5 mb-3">
            Entitlement catalog
            <span class="badge rounded-pill text-bg-secondary ms-2">{{
              total.toLocaleString()
            }}</span>
          </h2>
          <p>All imported authorizations across connected applications.</p>
        </div>
        <div v-if="!items.length" class="text-center text-body-secondary p-4 p-md-5">
          <h3 class="fs-6 mb-2">No entitlements found</h3>
          <p>
            {{
              search || applicationId
                ? 'No entitlements match these filters.'
                : 'Import an application inventory to populate this catalog.'
            }}
          </p>
        </div>
        <div v-else class="table-responsive">
          <table class="table align-top text-nowrap">
            <thead>
              <tr>
                <th>Name</th>
                <th>Application</th>
                <th>Kind</th>
                <th>Status</th>
                <th>Members</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in items" :key="item.id">
                <td class="text-nowrap">
                  <a
                    :href="
                      directoryHash(
                        `entitlements/${encodeURIComponent(item.id)}`,
                        filters(),
                        offset,
                      )
                    "
                    >{{ item.name }}</a
                  ><span
                    v-if="item.privileged"
                    class="rounded-pill text-bg-warning small px-2 py-1 ms-2"
                    >Privileged</span
                  >
                </td>
                <td class="text-nowrap">
                  <a :href="`#applications/${item.applicationId}`">{{
                    item.application?.name || item.applicationId
                  }}</a>
                </td>
                <td class="text-nowrap">{{ item.kind }}</td>
                <td><StatusBadge :status="item.status" /></td>
                <td class="text-nowrap">{{ item.memberCount }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <nav
          class="d-flex flex-wrap align-items-center justify-content-between gap-3 p-3"
          aria-label="Entitlement pages"
        >
          <AppButton
            :disabled="offset === 0"
            @click="load(offset - 25)"
            type="submit"
            label="Previous"
          />
          <span role="status"
            >{{ total ? `${offset + 1}–${Math.min(offset + 25, total)}` : '0' }} of
            {{ total.toLocaleString() }} entitlements</span
          >
          <AppButton
            :disabled="offset + 25 >= total"
            @click="load(offset + 25)"
            type="submit"
            label="Next"
          />
        </nav>
      </section>
      <template v-else-if="selected"
        ><WorkspaceHeading>{{ selected.name }}</WorkspaceHeading>
        <HistoryLink v-if="selected" type="authorizations" :object-id="selected.id" />
        <p class="text-body-secondary mb-4">
          {{ selected.application?.name || selected.applicationId }} · {{ selected.kind }} ·
          {{ selected.status }}<span v-if="selected.privileged"> · Privileged</span>
        </p>
        <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
        <section class="card p-3 p-md-4 mt-4">
          <h2 class="fs-5 mb-3">Ownership</h2>
          <p>Choose the identity or workgroup responsible for this entitlement.</p>
          <OwnerSelector
            v-model:identity-id="ownerIdentityId"
            v-model:workgroup-id="ownerWorkgroupId"
            :request="request"
            label="Entitlement owner"
            :disabled="saving"
          />
          <div class="d-flex justify-content-end mt-3">
            <AppButton
              :disabled="saving"
              @click="saveOwner"
              type="submit"
              variant="primary"
              :label="saving ? 'Saving…' : 'Save owner'"
            />
          </div>
        </section>
        <section
          v-if="multipleAccountTypes || provisioningAccountType !== null || accountTypeError"
          class="card p-3 p-md-4 mt-4"
        >
          <h2 class="fs-5">Provisioning account type</h2>
          <p class="form-text">
            Access to this entitlement uses this account type unless its role specifies an override.
            The matching identity type/account type policy supplies account mappings.
          </p>
          <p v-if="accountTypeError" class="alert alert-danger">{{ accountTypeError }}</p>
          <FormField
            label="Account type"
            label-class="form-label"
            as="select"
            v-model="provisioningAccountType"
            :disabled="saving || !accountTypes.length"
            ><option :value="null">Application default</option>
            <option v-for="type in accountTypes" :key="type.key" :value="type.key">
              {{ type.label }}
            </option></FormField
          >
          <div>
            <AppButton
              :disabled="saving || !accountTypes.length"
              @click="saveAccountType"
              type="submit"
              variant="primary"
              label="Save account type"
            />
          </div>
        </section>
        <WorkflowBindings
          v-if="selected"
          :key="selected.id"
          :target-id="selected.id"
          target-type="authorization"
          :request="request"
        />
        <section class="card p-3 p-md-4 mt-4">
          <h2 class="fs-5 mb-3">Authorization details</h2>
          <dl class="row gy-3 mt-3 mb-0">
            <dt class="col-sm-3 text-body-secondary fw-normal text-break">Description</dt>
            <dd class="col-sm-9 text-break mb-0">{{ selected.description || '—' }}</dd>
            <dt class="col-sm-3 text-body-secondary fw-normal text-break">External ID</dt>
            <dd class="col-sm-9 text-break mb-0">{{ selected.externalId }}</dd>
            <dt class="col-sm-3 text-body-secondary fw-normal text-break">Attributes</dt>
            <dd class="col-sm-9 text-break mb-0">
              <pre class="record-json text-break mb-0">{{
                JSON.stringify(selected.attributes, null, 2)
              }}</pre>
            </dd>
          </dl>
        </section>
        <section class="card p-3 p-md-4 mt-4" :aria-busy="membersBusy">
          <h2 class="fs-5 mb-3">
            Members
            <span class="badge rounded-pill text-bg-secondary ms-2">{{
              selected.memberCount.toLocaleString()
            }}</span>
          </h2>
          <FormField
            label="Find a member"
            v-model="memberSearch"
            type="search"
            maxlength="200"
            placeholder="Search account or external ID"
          />
          <p v-if="membersBusy" role="status">Loading members…</p>
          <p v-else-if="membersError" class="alert alert-danger" role="alert">
            {{ membersError }}
            <AppButton @click="loadMembers(memberOffset)" type="submit" label="Retry" />
          </p>
          <template v-else>
            <p v-if="!memberTotal">
              {{
                memberSearch.trim()
                  ? 'No members match your search.'
                  : 'No members are assigned to this authorization.'
              }}
            </p>
            <div v-else class="table-responsive">
              <table class="table align-top text-nowrap">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th>External ID</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="member in members" :key="member.id">
                    <td class="text-nowrap">{{ member.username }}</td>
                    <td class="text-nowrap">{{ member.kind }}</td>
                    <td><StatusBadge :status="member.status" /></td>
                    <td class="text-nowrap">{{ member.externalId }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>
          <nav
            v-if="memberTotal"
            class="d-flex flex-wrap align-items-center justify-content-between gap-3 mt-3"
            aria-label="Member pagination"
          >
            <AppButton
              :disabled="membersBusy || !!membersError || memberOffset === 0"
              @click="loadMembers(memberOffset - 50)"
              type="submit"
              label="Previous"
            />
            <span role="status"
              >{{ memberOffset + 1 }}–{{ Math.min(memberOffset + 50, memberTotal) }} of
              {{ memberTotal.toLocaleString()
              }}{{ memberSearch.trim() ? ' matching members' : ' members' }}</span
            >
            <AppButton
              :disabled="membersBusy || !!membersError || memberOffset + 50 >= memberTotal"
              @click="loadMembers(memberOffset + 50)"
              type="submit"
              label="Next"
            />
          </nav>
        </section>
      </template>
      <p v-else class="alert alert-danger">
        This entitlement is not in the catalog.
        <AppButton @click="open()" type="submit" label="Return to catalog" />
      </p>
    </template>
  </section>
</template>
<style scoped>
.record-json {
  white-space: pre-wrap;
}
</style>
