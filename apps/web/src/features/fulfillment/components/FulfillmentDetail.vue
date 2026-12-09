<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { computed, onMounted, ref } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import { directoryHash } from '../../../shared/directory-query';
import {
  date,
  operationStatus,
  statusLabel,
  type OperationDetail,
  type Page,
} from '../fulfillment';

const props = defineProps<{
  request: ApiRequest;
  operation: OperationDetail;
  isAdmin: boolean;
  scope: string;
  busy: boolean;
  comment: string;
  account: string;
}>();
const emit = defineEmits<{
  'update:comment': [value: string];
  'update:account': [value: string];
  act: [action: string, body?: unknown];
}>();
const status = computed(() => operationStatus(props.operation));
const evidence = ref<Page<{ id: string; name: string; present: boolean | null }>>({
  items: [],
  total: 0,
  offset: 0,
  limit: 25,
});
const entitlementSearch = ref(''),
  accountSearch = ref('');
const candidates = ref<Page<{ id: string; username: string }>>({
  items: [],
  total: 0,
  offset: 0,
  limit: 25,
});
const error = ref(''),
  loading = ref(false),
  loadingAccounts = ref(false),
  accountError = ref('');
async function loadEvidence(offset = 0) {
  if (loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    evidence.value = await props.request(
      `fulfillment/${props.operation.id}/entitlements?${new URLSearchParams({ scope: props.scope, search: entitlementSearch.value, offset: String(offset) })}`,
    );
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to load access requirements';
  } finally {
    loading.value = false;
  }
}
async function loadAccounts(offset = 0) {
  if (loadingAccounts.value) return;
  loadingAccounts.value = true;
  accountError.value = '';
  try {
    candidates.value = await props.request(
      `fulfillment/${props.operation.id}/accounts?${new URLSearchParams({ scope: props.scope, search: accountSearch.value, offset: String(offset) })}`,
    );
  } catch (e) {
    accountError.value = e instanceof Error ? e.message : 'Unable to load accounts';
  } finally {
    loadingAccounts.value = false;
  }
}
const canSelectAccount = computed(
  () => props.isAdmin && ['needs_account', 'manual', 'failed'].includes(status.value),
);
onMounted(() => {
  void loadEvidence();
  if (canSelectAccount.value) void loadAccounts();
});
</script>
<template>
  <section class="card p-3 p-md-4" aria-label="Selected fulfillment operation">
    <div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
      <div>
        <div class="small text-body-secondary">
          {{ operation.request_action === 'remove' ? 'Remove access' : 'Grant access' }}
        </div>
        <h2 class="fs-4 fw-semibold mb-1">
          {{ operation.identity_name || 'Identity unavailable' }}
        </h2>
        <p class="mb-0 text-body-secondary">{{ operation.application_name }}</p>
      </div>
      <StatusBadge :status="status" :label="statusLabel(operation)" />
    </div>
    <dl class="row small mb-3">
      <dt class="col-sm-4">Account</dt>
      <dd class="col-sm-8">
        {{ operation.account_name || 'No account selected'
        }}<span v-if="operation.account_type" class="text-body-secondary">
          · {{ operation.account_type }}</span
        >
      </dd>
      <dt class="col-sm-4">Assigned to</dt>
      <dd class="col-sm-8">
        {{
          operation.owner_name || operation.owner_workgroup_name || 'No fulfillment owner assigned'
        }}<span v-if="operation.owner_workgroup_name && operation.owner_name">
          · {{ operation.owner_workgroup_name }}</span
        >
      </dd>
      <dt class="col-sm-4">Created</dt>
      <dd class="col-sm-8">{{ date(operation.created_at) }}</dd>
    </dl>

    <section class="border rounded p-3 mb-4" aria-label="Next step">
      <h3 class="fs-6 fw-semibold">
        {{ status === 'verified' ? 'Required access confirmed' : 'Next step' }}
      </h3>
      <template v-if="status === 'needs_account'">
        <p class="mb-0">
          Multiple accounts match this identity and account type.
          {{
            isAdmin
              ? 'Select the account that should receive this change below.'
              : 'An administrator must select the account before this change can continue.'
          }}
        </p>
      </template>
      <template v-else-if="status === 'manual'">
        <p>
          Make the changes listed below in {{ operation.application_name }}, then record what you
          changed. Completion evidence does not verify the application state.
        </p>
        <p v-if="!operation.account_id" class="mb-0">
          An administrator must first import or correlate an account and select it for this
          operation.
        </p>
        <template v-else>
          <label class="form-label w-100"
            >Completion evidence
            <textarea
              class="form-control mt-1"
              :value="comment"
              :disabled="busy"
              rows="3"
              maxlength="2000"
              placeholder="Describe the changes made in the application"
              @input="emit('update:comment', ($event.target as HTMLTextAreaElement).value)"
            />
          </label>
          <AppButton
            :disabled="busy || !comment.trim()"
            @click="emit('act', 'attest', { comment })"
            type="submit"
            variant="primary"
            label="Record completion"
          />
        </template>
      </template>
      <template v-else-if="status === 'failed'">
        <p>Execution failed. Review the error and account selection before retrying.</p>
        <p v-if="operation.error" class="text-danger text-break">{{ operation.error }}</p>
        <AppButton
          v-if="isAdmin"
          :disabled="busy"
          @click="emit('act', 'retry')"
          type="submit"
          variant="primary"
          label="Retry operation"
        />
        <p v-else class="mb-0">
          An administrator must resolve the failure and retry this operation.
        </p>
      </template>
      <template v-else-if="status === 'awaiting_verification'">
        <p>
          The required access has not yet been confirmed. Verification reads the application where
          supported; otherwise it needs a successful full aggregation started after execution or
          manual completion.
        </p>
        <p v-if="operation.error" class="small text-body-secondary text-break">
          {{ operation.error }}
        </p>
        <p class="small text-body-secondary">
          Checking again queues verification. It does not start an aggregation.
        </p>
        <AppButton
          :disabled="busy"
          @click="emit('act', 'verify')"
          type="submit"
          variant="outline-primary"
          label="Check source again"
        />
        <a v-if="isAdmin" href="#tasks" class="btn btn-link">Open Tasks</a>
      </template>
      <p v-else-if="status === 'verified'" class="mb-0">
        Source evidence matched the required access on {{ date(operation.verified_at) }}.
      </p>
      <p v-else class="mb-0">
        {{
          operation.status === 'running'
            ? 'The worker is applying this change.'
            : 'This change is queued for background processing.'
        }}
        The page updates automatically.
      </p>
    </section>

    <section aria-label="Required access" class="mb-4">
      <h3 class="fs-6 fw-semibold">
        Required access <span class="text-body-secondary">({{ operation.entitlement_count }})</span>
      </h3>
      <p class="small text-body-secondary">
        These requirements reflect valid grants when this operation was last evaluated. Access
        supported by another valid grant must remain.
      </p>
      <form
        v-if="operation.entitlement_count > 25"
        class="d-flex gap-2 mb-2"
        @submit.prevent="loadEvidence(0)"
      >
        <input
          v-model="entitlementSearch"
          type="search"
          maxlength="200"
          class="form-control"
          aria-label="Search required access"
          placeholder="Search required access"
          :disabled="loading"
        />
        <AppButton :disabled="loading" type="submit" label="Search" />
      </form>
      <p v-if="error" class="text-danger" role="alert">
        {{ error }}
        <AppButton
          :disabled="loading"
          @click="loadEvidence(evidence.offset)"
          class="btn-sm"
          type="submit"
          variant="link"
          label="Try again"
        />
      </p>
      <p v-if="loading" role="status">Loading access requirements…</p>
      <ul v-else class="list-group list-group-flush">
        <li v-for="entry in evidence.items" :key="entry.id" class="list-group-item px-0">
          <strong>{{ entry.name }}</strong>
          <span class="d-block small text-body-secondary">{{
            entry.present === true
              ? operation.request_action === 'remove'
                ? 'Keep access — another valid grant requires it'
                : 'Access must be present'
              : entry.present === false
                ? 'Access must be absent'
                : 'Pending evaluation — the worker will calculate the required state'
          }}</span>
        </li>
      </ul>
      <p v-if="!loading && !error && !evidence.items.length" class="text-body-secondary small">
        No access requirements match.
      </p>
      <DirectoryPager
        v-if="evidence.total > 25"
        :total="evidence.total"
        :offset="evidence.offset"
        :count="evidence.items.length"
        :limit="25"
        :disabled="loading || busy"
        label="Required access pages"
        @page="loadEvidence"
      />
    </section>

    <details v-if="canSelectAccount" :open="!operation.account_id" class="border rounded p-3 mb-4">
      <summary class="fw-semibold">
        {{ operation.account_id ? 'Change selected account' : 'Select an account' }}
      </summary>
      <p class="small text-body-secondary mt-2">
        Only accounts linked to this identity, application and required account type can be
        selected. Selecting an account queues the operation again.
      </p>
      <form class="d-flex gap-2 mb-2" @submit.prevent="loadAccounts(0)">
        <input
          v-model="accountSearch"
          type="search"
          maxlength="200"
          aria-label="Search eligible accounts"
          placeholder="Search accounts"
          class="form-control"
          :disabled="loadingAccounts || busy"
        />
        <AppButton :disabled="loadingAccounts || busy" type="submit" label="Search" />
      </form>
      <p v-if="accountError" class="text-danger" role="alert">{{ accountError }}</p>
      <label class="form-label w-100"
        >Account
        <select
          class="form-select mt-1"
          :value="account"
          :disabled="loadingAccounts || busy || !!accountError"
          @change="emit('update:account', ($event.target as HTMLSelectElement).value)"
        >
          <option value="" disabled>Select an account</option>
          <option v-for="candidate in candidates.items" :key="candidate.id" :value="candidate.id">
            {{ candidate.username }}
          </option>
        </select>
      </label>
      <DirectoryPager
        v-if="candidates.total > 25"
        :total="candidates.total"
        :offset="candidates.offset"
        :count="candidates.items.length"
        :limit="25"
        :disabled="loadingAccounts || busy"
        label="Eligible account pages"
        @page="loadAccounts"
      />
      <p
        v-if="!loadingAccounts && !accountError && !candidates.total"
        class="small text-body-secondary"
      >
        No eligible accounts match. Create the account in the application if needed, then import and
        correlate it to this identity.
      </p>
      <a
        v-if="!operation.account_id"
        :href="directoryHash('accounts', { applicationId: operation.application_id })"
        class="d-block small mb-3"
        >Open application accounts</a
      >
      <AppButton
        :disabled="
          busy ||
          loadingAccounts ||
          !!accountError ||
          !account ||
          !candidates.items.some((a) => a.id === account)
        "
        @click="emit('act', 'account', { accountId: account })"
        type="submit"
        variant="outline-primary"
        label="Use account"
      />
    </details>

    <section
      v-if="operation.attested_at || operation.verified_at"
      class="border-top pt-3 mb-3"
      aria-label="Completion and verification evidence"
    >
      <h3 class="fs-6 fw-semibold">Completion and verification</h3>
      <p v-if="operation.attested_at" class="small mb-1">
        Manual completion recorded {{ date(operation.attested_at) }}.
      </p>
      <p v-if="operation.attestation" class="small evidence-comment">{{ operation.attestation }}</p>
      <p class="small mb-0">
        {{
          operation.verified_at
            ? `Source verified ${date(operation.verified_at)}.`
            : 'Source verification is still pending.'
        }}
      </p>
    </section>
    <a
      v-if="isAdmin && operation.request_id"
      :href="`#request-insight?id=${encodeURIComponent(operation.request_id)}`"
      class="align-self-start"
      >View originating request</a
    >
    <p v-else-if="operation.certification_item_id" class="small text-body-secondary mb-0">
      Origin: access review decision
    </p>
    <details class="border-top pt-3 mt-3 small text-body-secondary">
      <summary>Operation details</summary>
      <dl class="mt-2 mb-0">
        <dt>Reason</dt>
        <dd>{{ operation.origin?.reason || 'No reason recorded' }}</dd>
        <dt>Operation ID</dt>
        <dd class="text-break">{{ operation.id }}</dd>
        <dt>Execution status</dt>
        <dd>{{ operation.status }} · {{ operation.attempts }} attempts</dd>
        <dt v-if="operation.origin?.actor">Initiated by</dt>
        <dd v-if="operation.origin?.actor" class="text-break">{{ operation.origin.actor }}</dd>
        <dt v-if="operation.origin?.recordedAt">Recorded</dt>
        <dd v-if="operation.origin?.recordedAt">{{ date(operation.origin.recordedAt) }}</dd>
        <dt v-if="operation.campaign_id">Review campaign ID</dt>
        <dd v-if="operation.campaign_id" class="text-break">{{ operation.campaign_id }}</dd>
        <dt v-if="operation.certification_item_id">Review item ID</dt>
        <dd v-if="operation.certification_item_id" class="text-break">
          {{ operation.certification_item_id }}
        </dd>
        <dt v-if="operation.origin?.correlationId">Correlation ID</dt>
        <dd v-if="operation.origin?.correlationId" class="text-break">
          {{ operation.origin.correlationId }}
        </dd>
      </dl>
    </details>
  </section>
</template>
<style scoped>
input {
  min-width: 0;
}
.evidence-comment {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
