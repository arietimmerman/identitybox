<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AccountEntitlements from '../components/AccountEntitlements.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import HistoryLink from '../../../shared/components/HistoryLink.vue';
import type { ApiRequest, Page } from '../../../shared/api/api-client';

import ObjectTags from '../../../shared/components/ObjectTags.vue';
import ReportDirectory from '../../../shared/components/ReportDirectory.vue';
import { computed, ref } from 'vue';
import { usePagedQuery } from '../../../shared/composables/use-paged-query';
import { directoryHash } from '../../../shared/directory-query';
import { useDirectoryRoute } from '../../../shared/composables/use-directory-route';
import { useMutation } from '../../../shared/composables/use-mutation';
import AppDialog from '../../../shared/components/AppDialog.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import IdentitySelector from '../../../shared/components/IdentitySelector.vue';
type Account = {
  id: string;
  username: string;
  externalId: string;
  kind: string;
  accountType: string;
  accountTypeLabel?: string;
  status: string;
  version: number;
  identityId: string | null;
  manuallyCorrelated: boolean;
  lastObservedAt: string | null;
  attributes: Record<string, unknown>;
  application: { id: string; name: string } | null;
  identity: { id: string; displayName: string; email: string | null } | null;
};
const props = defineProps<{
  request: ApiRequest;
}>();
const selectedId = ref(
  location.hash.split('?')[0].startsWith('#accounts/')
    ? decodeURIComponent(location.hash.split('?')[0].slice('#accounts/'.length))
    : '',
);
const selected = computed(() => items.value.find((account) => account.id === selectedId.value));
const search = ref(''),
  applicationId = ref(''),
  correlation = ref(''),
  status = ref(''),
  accountType = ref(''),
  identityFilter = ref(''),
  reportQuery = ref('');
const offset = ref(0),
  notice = ref(''),
  actionError = ref('');
const resetting = ref<Account | null>(null);
const editing = ref<Account | null>(null),
  identityId = ref('');
const mutation = useMutation('Unable to save identity link');
const { busy: saving, error: saveError } = mutation;
const query = usePagedQuery<Account, Page<Account>>({
  limit: 25,
  errorMessage: 'Unable to load accounts',
  fetch: (page) => {
    const params = new URLSearchParams({ offset: String(page), limit: '25' });
    params.set('id', selectedId.value);
    return props.request(`accounts?${params}`);
  },
  onPage: (page) => {
    directory.sync(page.offset);
  },
});
const { items, busy: loading, error } = query;
const load = async (page = 0) => {
  if (selectedId.value) await query.load(page);
};
const directory = useDirectoryRoute(
  'accounts',
  {
    search,
    applicationId,
    correlation,
    status,
    accountType,
    identityId: identityFilter,
    query: reportQuery,
  },
  {
    selectedId,
    offset,
    load,
    cancel: query.cancel,
    schedule: query.schedule,
    onRoute: () => {
      closeEditor();
      resetting.value = null;
    },
  },
);
const { filters } = directory;
async function edit(account: Account) {
  editing.value = account;
  identityId.value = account.identityId ?? '';
  saveError.value = '';
  notice.value = '';
}
function closeEditor() {
  editing.value = null;
}
async function save() {
  if (!editing.value || !identityId.value || saving.value) return;
  const account = editing.value;
  await mutation.run(async () => {
    await props.request(
      `accounts/${account.id}/correlation`,
      { identityId: identityId.value, version: account.version },
      'PUT',
    );
    notice.value = `Identity link saved for ${account.username}.`;
    closeEditor();
    await load();
  });
}
async function resetCorrelation() {
  if (!resetting.value?.manuallyCorrelated || saving.value) return;
  const account = resetting.value;
  await mutation.run(async () => {
    await props.request(
      `accounts/${account.id}/correlation`,
      { identityId: null, version: account.version },
      'PUT',
    );
    resetting.value = null;
    notice.value = `Correlation reset for ${account.username}. The account is now uncorrelated and will use automatic correlation on the next aggregation.`;
    await load();
  });
}
function confirmReset(account: Account) {
  if (!account.manuallyCorrelated) return;
  resetting.value = account;
  saveError.value = '';
  notice.value = '';
}
function date(value: string | null) {
  return value ? new Date(value).toLocaleString() : 'Never observed';
}
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4 accounts-page">
    <template v-if="selectedId">
      <a :href="directoryHash('accounts', filters(), offset)">← Back to accounts</a>
      <p v-if="loading" role="status">Loading account…</p>
      <p v-else-if="error" class="alert alert-danger" role="alert">
        {{ error }} <AppButton @click="load()" type="submit" label="Retry" />
      </p>
      <template v-else-if="selected">
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
          <div>
            <WorkspaceHeading context="Application account">{{
              selected.username
            }}</WorkspaceHeading>
            <HistoryLink v-if="selected" type="accounts" :object-id="selected.id" />
            <p class="text-body-secondary mb-4">
              <a v-if="selected.application" :href="`#applications/${selected.application.id}`">{{
                selected.application.name
              }}</a
              ><span v-else>Application unavailable</span> ·
              {{ selected.accountTypeLabel || selected.accountType }}
            </p>
          </div>
        </div>
        <section class="card p-3 p-md-4 mt-4">
          <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
            <h2 class="fs-5 mb-0">Linked identity</h2>
            <AppButton
              :disabled="saving"
              @click="edit(selected)"
              type="submit"
              variant="primary"
              :label="selected.identityId ? 'Change identity' : 'Link identity'"
            />
          </div>
          <template v-if="selected.identityId"
            ><a :href="`#identities/${selected.identityId}`">{{
              selected.identity?.displayName || selected.identityId
            }}</a>
            <p v-if="selected.identity?.email">{{ selected.identity.email }}</p></template
          >
          <p v-else>
            This account is not linked to an identity. Link it to the person or subject it belongs
            to.
          </p>
          <div v-if="selected.manuallyCorrelated" class="mt-3">
            <span class="badge text-bg-info me-2">Manually correlated</span>
            <AppButton
              :disabled="saving"
              @click="confirmReset(selected)"
              type="submit"
              label="Reset manual correlation"
            />
          </div>
        </section>
        <section class="card p-3 p-md-4 mt-4">
          <ObjectTags
            :key="selected.id"
            resource="accounts"
            :object-ids="[selected.id]"
            :request="request"
            detail
          />
          <h2 class="fs-5 mb-3">Account details</h2>
          <dl class="row gy-3 mb-0 mt-3">
            <dt class="col-sm-3 text-body-secondary fw-normal text-break">Status</dt>
            <dd class="col-sm-9 mb-0 text-break">
              <StatusBadge :status="selected.status" />
            </dd>
            <dt class="col-sm-3 text-body-secondary fw-normal text-break">Account type</dt>
            <dd class="col-sm-9 mb-0 text-break">
              {{ selected.accountTypeLabel || selected.accountType }}
            </dd>
            <dt class="col-sm-3 text-body-secondary fw-normal text-break">Kind</dt>
            <dd class="col-sm-9 mb-0 text-break">{{ selected.kind }}</dd>
            <dt class="col-sm-3 text-body-secondary fw-normal text-break">External ID</dt>
            <dd class="col-sm-9 mb-0 text-break">{{ selected.externalId }}</dd>
            <dt class="col-sm-3 text-body-secondary fw-normal text-break">Account ID</dt>
            <dd class="col-sm-9 mb-0 text-break">{{ selected.id }}</dd>
            <dt class="col-sm-3 text-body-secondary fw-normal text-break">Last observed</dt>
            <dd class="col-sm-9 mb-0 text-break">{{ date(selected.lastObservedAt) }}</dd>
          </dl>
        </section>
        <AccountEntitlements :key="selected.id" :account-id="selected.id" :request="request" />
        <section class="card p-3 p-md-4 mt-4">
          <h2 class="fs-5 mb-3">Account attributes</h2>
          <dl class="row gy-3 mb-0 mt-3" v-if="Object.keys(selected.attributes).length">
            <template v-for="(value, key) in selected.attributes" :key="key"
              ><dt class="col-sm-3 text-body-secondary fw-normal text-break">{{ key }}</dt>
              <dd class="col-sm-9 mb-0 text-break">
                <pre
                  class="record-json text-break mb-0"
                  v-if="value !== null && typeof value === 'object'"
                  >{{ JSON.stringify(value, null, 2) }}</pre
                >
                <span v-else>{{ value === null || value === '' ? '—' : value }}</span>
              </dd></template
            >
          </dl>
          <p v-else>No attributes have been collected for this account.</p>
        </section>
      </template>
      <p v-else class="alert alert-secondary" role="status">This account could not be found.</p>
    </template>
    <p v-if="actionError" class="alert alert-danger" role="alert">{{ actionError }}</p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <AppDialog
      v-if="resetting"
      :open="true"
      title="Reset manual correlation"
      :busy="saving"
      @close="resetting = null"
    >
      <p>
        Reset the identity correlation for <strong>{{ resetting.username }}</strong
        >?
      </p>
      <p>
        This clears the current identity link and removes this account’s observed access from that
        identity. The next account aggregation will use the application’s automatic correlation
        rules. If no identity matches, the account stays uncorrelated.
      </p>
      <p v-if="saveError" class="alert alert-danger" role="alert">{{ saveError }}</p>
      <template #footer>
        <AppButton :disabled="saving" @click="resetting = null" type="submit" label="Cancel" />
        <AppButton
          :disabled="saving"
          @click="resetCorrelation"
          type="submit"
          variant="primary"
          :label="saving ? 'Resetting…' : 'Reset correlation'"
        />
      </template>
    </AppDialog>
    <AppDialog
      v-if="editing"
      :open="true"
      :title="editing.identityId ? 'Change linked identity' : 'Correlate account'"
      :busy="saving"
      @close="closeEditor"
    >
      <p>
        <strong>{{ editing.username }}</strong> · {{ editing.application?.name }} ·
        {{ editing.externalId }}
      </p>
      <p>
        Currently linked to:
        <strong>{{ editing.identity?.displayName || editing.identityId || 'No identity' }}</strong
        ><span v-if="editing.identity?.email"> ({{ editing.identity.email }})</span>.
      </p>
      <p>Saving creates a manual identity link that is preserved during automatic correlation.</p>
      <IdentitySelector
        v-model="identityId"
        :request="request"
        label="Link to identity"
        title="Choose the identity for this account"
        :disabled="saving"
      />
      <p
        v-if="editing.identityId && identityId && editing.identityId !== identityId"
        class="alert alert-secondary"
      >
        Saving will move this account’s identity link and its observed access to the selected
        identity.
      </p>
      <p v-if="saveError" class="alert alert-danger" role="alert">{{ saveError }}</p>
      <template #footer>
        <AppButton :disabled="saving" @click="closeEditor" type="submit" label="Cancel" /><AppButton
          :disabled="saving || !identityId || identityId === editing.identityId"
          @click="save"
          type="submit"
          variant="primary"
          :label="saving ? 'Saving…' : 'Save identity link'"
        />
      </template>
    </AppDialog>
    <ReportDirectory v-if="!selectedId" :request="request" dataset="accounts" />
  </section>
</template>
<style scoped>
.record-json {
  white-space: pre-wrap;
}
</style>
