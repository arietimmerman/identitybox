<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import RequestFormQueue from '../components/RequestFormQueue.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from 'vue';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import ApprovalRoleDetails from '../components/ApprovalRoleDetails.vue';
import RequestItemSummary from '../components/RequestItemSummary.vue';
import RecipientRuleEditor from '../components/RecipientRuleEditor.vue';
import { scopeSummary, type RecipientRule } from '../recipient-rule';
import { empty, type Catalog } from '../../../shared/query-model';
import IdentityListSelector from '../../../shared/components/IdentityListSelector.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import RemoveAccess from '../components/RemoveAccess.vue';
import WorkflowBuilder from '../components/WorkflowBuilder.vue';
import RequestableCatalog from '../components/RequestableCatalog.vue';
import AccessTargetSelector from '../components/AccessTargetSelector.vue';
import { targetKey, type CatalogTarget } from '../catalog';
import type { Workflow } from '../workflow';
type Person = { id: string; displayName: string; email?: string | null };
import type { RequestRecord } from '../request';
import ApprovalQueue from './ApprovalQueue.vue';
import ApprovalHistory from './ApprovalHistory.vue';
import WorkQueueTabs from '../../../shared/components/WorkQueueTabs.vue';
type IdentityType = { key: string; displayName: string };
type IdentityAttribute = { id: string; key: string; displayName: string };
const props = defineProps<{
  request: ApiRequest;
  isAdmin: boolean;
  view: 'requests' | 'approvals' | 'admin';
}>();
const tab = ref<'remove' | 'catalog' | 'mine' | 'approvals' | 'admin'>(
  props.view === 'approvals'
    ? 'approvals'
    : props.view === 'admin'
      ? 'admin'
      : new URLSearchParams(location.hash.split('?')[1] ?? '').get('action') === 'remove'
        ? 'remove'
        : 'catalog',
);
const requests = ref<RequestRecord[]>([]),
  pending = ref<RequestRecord[]>([]),
  workflows = ref<Workflow[]>([]);
const selectedPeople = ref<Person[]>([]),
  chosenTargets = ref<CatalogTarget[]>([]),
  comment = ref(''),
  policy = ref({ allowSelf: true, delegation: [] as Record<string, unknown>[] });
const attributeKey = ref('');
const identityAttributes = ref<IdentityAttribute[]>([]);
const savedPolicy = ref('');
const policySnapshot = computed(() =>
  JSON.stringify({ allowSelf: policy.value.allowSelf, delegation: policy.value.delegation }),
);
const policyDirty = computed(() => savedPolicy.value !== policySnapshot.value);
const ownerDelegation = computed({
  get: () => policy.value.delegation.some((r) => r.type === 'owner'),
  set: (enabled: boolean) => {
    policy.value.delegation = policy.value.delegation.filter((r) => r.type !== 'owner');
    if (enabled) policy.value.delegation.push({ type: 'owner' });
  },
});
const managerScope = computed({
  get: () =>
    policy.value.delegation.some((rule) => rule.type === 'manager' && rule.depth === 'hierarchy')
      ? 'hierarchy'
      : policy.value.delegation.some((rule) => rule.type === 'manager')
        ? 'direct'
        : 'none',
  set: (depth: string) => {
    policy.value.delegation = policy.value.delegation.filter((rule) => rule.type !== 'manager');
    if (depth !== 'none') policy.value.delegation.push({ type: 'manager', depth });
  },
});
const attributeRules = computed(() =>
  policy.value.delegation.filter((rule) => rule.type === 'attribute'),
);
const advancedRules = computed(() =>
  policy.value.delegation.filter((rule) => rule.type === 'filter'),
);
const filterCatalog = ref<Catalog>({});
const advancedOverviewTitle = ref<HTMLHeadingElement>();
const advancedDraft = ref<RecipientRule | null>(null);
const editingRule = ref<Record<string, unknown> | null>(null);
function editAdvancedRule(rule?: Record<string, unknown>) {
  if (!rule && policy.value.delegation.length >= 10) return;
  editingRule.value = rule ?? null;
  advancedDraft.value = rule
    ? (JSON.parse(JSON.stringify(rule)) as RecipientRule)
    : { type: 'filter', requesterFilter: empty(), recipientFilter: empty() };
}
function applyAdvancedRule(rule: RecipientRule) {
  if (editingRule.value) {
    policy.value.delegation = policy.value.delegation.map((item) =>
      item === editingRule.value ? { ...item, ...rule } : item,
    );
  } else if (policy.value.delegation.length < 10) {
    policy.value.delegation.push(rule);
  }
  cancelAdvancedRule();
}
function cancelAdvancedRule(restoreFocus = true) {
  advancedDraft.value = null;
  editingRule.value = null;
  if (restoreFocus) void nextTick(() => advancedOverviewTitle.value?.focus());
}
function removeAdvancedRule(rule: Record<string, unknown>) {
  policy.value.delegation = policy.value.delegation.filter((item) => item !== rule);
}
function ruleSummary(filter: unknown) {
  return scopeSummary(filter as RecipientRule['requesterFilter'], filterCatalog.value);
}
const availableAttributes = computed(() =>
  identityAttributes.value.filter(
    (item) => !attributeRules.value.some((rule) => rule.key === item.key),
  ),
);
function attributeLabel(key: unknown) {
  return identityAttributes.value.find((item) => item.key === key)?.displayName ?? String(key);
}
watch(
  policySnapshot,
  () => {
    notice.value = '';
  },
  { flush: 'sync' },
);
const decisionComments = ref<Record<string, string>>({});
const adminLoaded = ref(false),
  adminSection = ref('policy');
const busy = ref(false),
  error = ref(''),
  notice = ref('');
function fail(e: unknown, fallback: string) {
  error.value = e instanceof Error ? e.message : fallback;
}
async function loadCatalog() {
  const result = await props.request<{
    items: CatalogTarget[];
    allowSelf: boolean;
    canRequestForOthers: boolean;
    requester: Person;
  }>('access-requests/catalog?includeItems=false');
  if (result.allowSelf && !selectedPeople.value.length) selectedPeople.value = [result.requester];
}
async function loadMine() {
  requests.value = await props.request<RequestRecord[]>('access-requests/mine');
}
const approvalId = ref('');
const approvalsReady = ref(false);
const pendingApprovalCount = ref<number | null>(null);
const approvalHistory = ref(false),
  historyStatus = ref(''),
  historyOffset = ref(0),
  historyTotal = ref(0);
function historyNavigate(offset = 0, id?: string) {
  const query = new URLSearchParams({ view: 'history' });
  if (historyStatus.value) query.set('status', historyStatus.value);
  if (offset) query.set('offset', String(offset));
  if (id) query.set('id', id);
  location.hash = '#access-approvals?' + query;
}

let approvalGeneration = 0;
async function loadApprovals() {
  const current = ++approvalGeneration;
  const query = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const id = query.get('id') ?? '';
  approvalHistory.value = query.get('view') === 'history';
  historyStatus.value = ['approved', 'rejected'].includes(query.get('status') ?? '')
    ? query.get('status')!
    : '';
  const offset = Number(query.get('offset') ?? 0);
  historyOffset.value = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
  approvalId.value = id;
  approvalsReady.value = true;
  pending.value = [];
  if (!id && !approvalHistory.value) return;
  if (!id && approvalHistory.value) {
    const params = new URLSearchParams({
      status: historyStatus.value,
      offset: String(historyOffset.value),
    });
    const result = await props.request<{ items: RequestRecord[]; total: number }>(
      `access-requests/approval-history?${params}`,
    );
    if (current === approvalGeneration) {
      pending.value = result.items;
      historyTotal.value = result.total;
    }
    return;
  }
  const records = id
    ? [await props.request<RequestRecord>(`access-requests/approvals/${encodeURIComponent(id)}`)]
    : await props.request<RequestRecord[]>('access-requests/approvals');
  if (current === approvalGeneration) pending.value = records;
}
async function loadAdmin() {
  const [p, w, types, catalog] = await Promise.all([
    props.request<typeof policy.value>('access-request-admin/policy'),
    props.request<Workflow[]>('access-request-admin/workflows'),
    props.request<IdentityType[]>('identity-configuration/types'),
    props.request<Catalog>('reporting/catalog').catch(() => ({})),
  ]);
  policy.value = { allowSelf: p.allowSelf, delegation: p.delegation ?? [] };
  filterCatalog.value = catalog;
  cancelAdvancedRule(false);
  workflows.value = w;
  const definitions = await Promise.all(
    types.map((type) =>
      props.request<IdentityAttribute[]>(
        `identity-configuration/types/${encodeURIComponent(type.key)}/attributes`,
      ),
    ),
  );
  identityAttributes.value = [
    ...new Map(definitions.flat().map((item) => [item.key, item])).values(),
  ].sort((a, b) => a.displayName.localeCompare(b.displayName));
  savedPolicy.value = policySnapshot.value;
  adminLoaded.value = true;
}
let refreshGeneration = 0;
async function refresh() {
  const current = ++refreshGeneration;
  busy.value = true;
  error.value = '';
  try {
    if (props.view === 'requests') await Promise.all([loadCatalog(), loadMine()]);
    else if (props.view === 'approvals') await loadApprovals();
    else await loadAdmin();
  } catch (e) {
    if (current === refreshGeneration) fail(e, 'Unable to load access requests');
  } finally {
    if (current === refreshGeneration) busy.value = false;
  }
}
async function submit() {
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    if (!selectedPeople.value.length || !chosenTargets.value.length)
      throw new Error('Select at least one identity and one access item.');
    const result = await props.request<RequestRecord>(
      'access-requests',
      {
        identityIds: selectedPeople.value.map((person) => person.id),
        targets: chosenTargets.value.map((t) => ({
          targetType: t.targetType,
          targetId: t.targetId,
        })),
        comment: comment.value,
      },
      'POST',
    );
    notice.value = `Request ${result.id.slice(0, 8)} submitted.`;
    if (result.items?.some((item) => item.workflowSteps?.[item.currentStep ?? -1]?.type === 'form'))
      tab.value = 'mine';
    chosenTargets.value = [];
    comment.value = '';
    await Promise.all([loadMine(), loadApprovals()]);
  } catch (e) {
    fail(e, 'Unable to submit request');
  } finally {
    busy.value = false;
  }
}
async function decision(id: string, value: 'approve' | 'reject', approvalComment = '') {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await props.request(
      `access-requests/approvals/${id}/decision`,
      { decision: value, comment: approvalComment },
      'POST',
    );
    await loadApprovals();
    notice.value = value === 'approve' ? 'Approval recorded.' : 'Rejection recorded.';
  } catch (e) {
    fail(e, 'Unable to record decision');
  } finally {
    busy.value = false;
  }
}
async function cancel(id: string) {
  busy.value = true;
  try {
    await props.request(`access-requests/${id}/cancel`, {}, 'POST');
    await loadMine();
  } catch (e) {
    fail(e, 'Unable to cancel request');
  } finally {
    busy.value = false;
  }
}
async function savePolicy() {
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    policy.value = await props.request('access-request-admin/policy', policy.value, 'PUT');
    savedPolicy.value = policySnapshot.value;
    notice.value = 'Request permissions saved.';
  } catch (e) {
    fail(e, 'Unable to save request permissions');
  } finally {
    busy.value = false;
  }
}
function removeAttribute(key: unknown) {
  policy.value.delegation = policy.value.delegation.filter(
    (rule) => rule.type !== 'attribute' || rule.key !== key,
  );
}
function addAttribute() {
  if (!availableAttributes.value.some((item) => item.key === attributeKey.value)) return;
  policy.value.delegation.push({ type: 'attribute', key: attributeKey.value });
  attributeKey.value = '';
}
function workflowSaved(workflow: Workflow) {
  workflows.value = [...workflows.value.filter((item) => item.id !== workflow.id), workflow].sort(
    (a, b) => a.name.localeCompare(b.name),
  );
}
function approvalRoute() {
  if (props.view === 'approvals') void refresh();
}
onMounted(() => {
  window.addEventListener('hashchange', approvalRoute);
  void refresh();
});
onScopeDispose(() => {
  approvalGeneration++;
  refreshGeneration++;
  window.removeEventListener('hashchange', approvalRoute);
});
</script>

<template>
  <section class="container-fluid px-3 px-lg-4 py-4 access-requests-page">
    <WorkspaceHeading>
      {{
        view === 'approvals'
          ? 'Approvals'
          : view === 'admin'
            ? 'Access request configuration'
            : 'Request access'
      }}
    </WorkspaceHeading>
    <p class="text-body-secondary mb-3">
      {{
        view === 'approvals'
          ? approvalId
            ? 'Review this approval record and its request context.'
            : approvalHistory
              ? 'Look back at your decisions and the requests behind them.'
              : 'Review proposed access changes. Each saved decision opens the next approval.'
          : view === 'admin'
            ? 'Choose who can request access, build approval workflows, and make roles or authorizations available to request.'
            : 'Request roles or application authorizations for yourself or eligible colleagues.'
      }}
    </p>
    <p
      v-if="error"
      class="alert"
      :class="approvalId ? 'alert-warning' : 'alert-danger'"
      role="alert"
    >
      {{ error }}
    </p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <nav v-if="view === 'requests'" class="nav nav-tabs mb-3" aria-label="My access request pages">
      <button
        class="nav-link"
        :class="{ active: tab === item }"
        :disabled="busy"
        v-for="item in ['catalog', 'remove', 'mine']"
        :key="item"
        :aria-pressed="tab === item"
        @click="tab = item as typeof tab"
      >
        {{
          item === 'mine' ? 'My requests' : item === 'remove' ? 'Remove access' : 'Request access'
        }}
      </button>
    </nav>
    <p v-if="busy" role="status">Loading…</p>
    <RemoveAccess v-if="tab === 'remove'" :request="request" @submitted="loadMine" />
    <template v-if="tab === 'catalog' && !busy"
      ><div class="row g-3 mb-3">
        <div class="col-lg-6">
          <section class="card h-100">
            <div class="p-3 border-bottom">
              <h2 class="fs-5 mb-3">Who needs access?</h2>
              <p>Select yourself or identities within your configured delegation scope.</p>
            </div>
            <div class="p-3 p-md-4">
              <IdentityListSelector
                v-model="selectedPeople"
                :request="request"
                label="Add a recipient"
                title="Choose an eligible recipient"
                options-path="access-requests/eligible-identities"
                detail-path="access-requests/eligible-identities"
                :max="20"
                :disabled="busy"
              />
            </div>
          </section>
        </div>
        <div class="col-lg-6">
          <section class="card h-100">
            <div class="p-3 border-bottom">
              <h2 class="fs-5 mb-3">What access is needed?</h2>
              <p>Each selected identity and access item starts its own workflow.</p>
            </div>
            <div class="p-3 p-md-4">
              <AccessTargetSelector v-model="chosenTargets" :request="request" :disabled="busy" />
            </div>
          </section>
        </div>
      </div>
      <section class="card p-3 p-md-4 mb-3">
        <h2 class="fs-5 mb-3">Review and submit</h2>
        <p>
          {{ selectedPeople.length }} identities · {{ chosenTargets.length }} access items ·
          {{ selectedPeople.length * chosenTargets.length }} workflow runs
        </p>
        <div class="d-flex flex-wrap gap-2 my-3">
          <span
            class="bg-body-tertiary rounded p-2"
            v-for="person in selectedPeople"
            :key="person.id"
            >{{ person.displayName }}</span
          ><span
            class="bg-body-tertiary rounded p-2"
            v-for="item in chosenTargets"
            :key="targetKey(item)"
            >{{ item.name }}
            <small class="d-block text-body-secondary mt-1">({{ item.targetType }})</small></span
          >
        </div>
        <FormField
          label="Request comment"
          as="textarea"
          v-model="comment"
          maxlength="2000"
          rows="3"
          placeholder="Add context for the approvers"
        /><AppButton
          :disabled="busy || !selectedPeople.length || !chosenTargets.length"
          @click="submit"
          type="submit"
          variant="primary"
          label="Submit request"
        /></section
    ></template>
    <RequestFormQueue v-if="tab === 'mine' && !busy" :request="request" @submitted="loadMine" />
    <section v-if="tab === 'mine' && !busy" class="card mb-3">
      <div class="p-3 border-bottom">
        <h2 class="fs-5 mb-3">My submitted requests</h2>
        <AppButton @click="refresh" :disabled="busy" type="submit" label="Refresh status" />
      </div>
      <div v-if="!requests.length" class="text-center text-body-secondary p-4 p-md-5">
        You have not submitted any requests.
      </div>
      <article v-for="record in requests" :key="record.id" class="p-3 p-md-4 border-top text-break">
        <div v-for="item in record.items" :key="item.id">
          <RequestItemSummary :item="item" :requester="record" />

          <p v-if="record.comment" class="bg-body-tertiary rounded p-3 text-break">
            <span class="d-block small text-body-secondary mb-1">Request comment</span
            >{{ record.comment }}
          </p>
          <p v-if="item.reason"><strong>Decision reason:</strong> {{ item.reason }}</p>
          <details v-if="item.approvals.length" class="mb-3">
            <summary>Approval history ({{ item.approvals.length }})</summary>
            <ul class="list-unstyled mt-2">
              <li v-for="approval in item.approvals" :key="approval.id" class="border-top py-2">
                Step {{ approval.stepIndex + 1 }} · {{ approval.approverName }} ·
                <StatusBadge :status="approval.status" /><span
                  v-if="approval.decidedAt"
                  class="small"
                >
                  · {{ new Date(approval.decidedAt).toLocaleString() }}</span
                >
                <p v-if="approval.comment" class="mb-0 mt-2">{{ approval.comment }}</p>
                <a
                  v-if="approval.id"
                  class="d-block small mt-2"
                  :href="`#access-approvals?id=${encodeURIComponent(approval.id)}`"
                  >View approval item</a
                >
                <p
                  v-if="
                    !isAdmin &&
                    record.requesterIdentityId &&
                    approval.approverIdentityId &&
                    approval.approverIdentityId !== record.requesterIdentityId
                  "
                  class="small text-warning-emphasis mt-2 mb-0"
                  role="status"
                >
                  You do not have access to this approval item; it is assigned to another approver.
                </p>
              </li>
            </ul>
          </details>
          <p v-if="item.fulfillmentNote">{{ item.fulfillmentNote }}</p>
          <p v-for="operation in item.fulfillment" :key="operation.id">
            Fulfillment: {{ operation.fulfillment.replaceAll('_', ' ')
            }}<span v-if="operation.error"> · {{ operation.error }}</span>
          </p>
        </div>
        <AppButton
          v-if="record.status === 'pending'"
          @click="cancel(record.id)"
          type="submit"
          label="Cancel pending items"
        />
        <details class="small text-body-secondary mt-3">
          <summary>Request details · {{ new Date(record.createdAt).toLocaleString() }}</summary>
          <dl class="row mt-2 mb-0">
            <dt class="col-sm-3">Request ID</dt>
            <dd class="col-sm-9 text-break">{{ record.requestId || record.id }}</dd>
            <dt class="col-sm-3">Request status</dt>
            <dd class="col-sm-9"><StatusBadge :status="record.status" /></dd>
            <dt class="col-sm-3">Submitted</dt>
            <dd class="col-sm-9">{{ new Date(record.createdAt).toLocaleString() }}</dd>
          </dl>
        </details>
      </article>
    </section>
    <WorkQueueTabs
      v-if="tab === 'approvals' && !approvalId"
      label="Approval views"
      :active="approvalHistory ? 'history' : 'pending'"
      :items="[
        {
          key: 'pending',
          label:
            'Pending approvals' +
            (pendingApprovalCount === null ? '' : ' (' + pendingApprovalCount + ')'),
          href: '#access-approvals',
        },
        { key: 'history', label: 'My decision history', href: '#access-approvals?view=history' },
      ]"
    />
    <ApprovalQueue
      v-if="tab === 'approvals' && approvalsReady && !approvalId && !approvalHistory"
      :request="request"
      @pending-count="pendingApprovalCount = $event"
    />
    <ApprovalHistory
      v-if="tab === 'approvals' && approvalsReady && approvalHistory && !approvalId"
      :request="request"
      :records="pending"
      :total="historyTotal"
      :offset="historyOffset"
      :status="historyStatus"
      :busy="busy"
      :error="!!error"
      @page="historyNavigate($event)"
      @filter="
        historyStatus = $event;
        historyNavigate();
      "
      @open="historyNavigate(historyOffset, $event)"
      @refresh="refresh"
    />
    <section v-if="tab === 'approvals' && approvalId && !busy" class="mb-3">
      <div class="mb-4">
        <h2 class="fs-5 mb-3">
          {{
            approvalId
              ? 'Approval item'
              : approvalHistory
                ? 'My decision history'
                : 'Approvals assigned to me'
          }}
        </h2>
        <AppButton
          v-if="approvalId && approvalHistory"
          @click="historyNavigate(historyOffset)"
          class="p-0"
          type="submit"
          variant="link"
          label="← My decision history"
        />
        <a v-else-if="approvalId" href="#access-approvals">← My pending approvals</a>
        <p v-else-if="!approvalHistory">Approve or reject pending workflow steps.</p>
        <p v-else>
          Your past approvals and rejections, most recent first. Your decision is separate from the
          overall request outcome.
        </p>
        <label v-if="approvalHistory && !approvalId" class="form-label"
          >Your decision
          <select v-model="historyStatus" class="form-select" @change="historyNavigate()">
            <option value="">All decisions</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
      </div>
      <div v-if="!pending.length && !error" class="text-center text-body-secondary p-4 p-md-5">
        {{ approvalHistory ? 'No decisions match this filter.' : 'No pending approvals.' }}
      </div>
      <article
        v-for="record in pending"
        :key="record.id"
        class="card shadow-sm p-3 p-md-4 mb-4 text-break"
      >
        <section
          v-for="item in record.items"
          :key="item.id"
          :class="{ 'border rounded p-3 mb-3': record.items.length > 1 }"
        >
          <RequestItemSummary :item="item" :requester="record">
            <template #access-details>
              <ApprovalRoleDetails
                v-if="item.targetType === 'role' && item.approvals[0]?.id"
                :request="request"
                :approval-id="item.approvals[0].id"
              />
            </template>
          </RequestItemSummary>
          <p v-if="record.comment" class="bg-body-tertiary rounded p-3 text-break">
            <span class="d-block small text-body-secondary mb-1">Request comment</span
            >{{ record.comment }}
          </p>
          <template v-if="approvalId || approvalHistory">
            <div v-for="approval in item.approvals" :key="approval.id" class="my-3">
              <strong>{{ approvalHistory ? 'Your decision' : approval.approverName }}</strong> ·
              Step {{ approval.stepIndex + 1 }} ·
              <StatusBadge :status="approval.status" />
              <p v-if="approval.decidedAt" class="small">
                Decided {{ new Date(approval.decidedAt).toLocaleString() }}
              </p>
              <p v-if="approval.comment" class="text-break">{{ approval.comment }}</p>
            </div>
            <p
              v-if="record.canDecide === false && !approvalHistory"
              class="alert alert-secondary"
              role="status"
            >
              This approval is read-only. Only the assigned approver can decide it while it is
              pending.
            </p>
          </template>
          <div
            v-for="approval in item.approvals.filter(
              (a) => a.status === 'pending' && record.canDecide !== false,
            )"
            :key="approval.id"
            class="bg-body-tertiary rounded p-3 my-3"
          >
            <span class="d-block fw-semibold mb-2">Your decision</span
            ><textarea
              class="form-control"
              v-model="decisionComments[approval.id]"
              :disabled="busy"
              :aria-label="`Decision comment for ${item.identityName}, ${item.targetName || item.targetType}`"
              rows="2"
              maxlength="2000"
              placeholder="Optional decision comment"
            ></textarea
            ><AppButton
              :disabled="busy"
              @click="decision(approval.id, 'approve', decisionComments[approval.id])"
              class="mt-2 me-2"
              type="submit"
              variant="primary"
              label="Approve"
            /><AppButton
              :disabled="busy"
              @click="decision(approval.id, 'reject', decisionComments[approval.id])"
              class="mt-2"
              type="submit"
              variant="outline-danger"
              label="Reject"
            />
          </div>
        </section>
        <details class="small text-body-secondary mt-3">
          <summary>Request details · {{ new Date(record.createdAt).toLocaleString() }}</summary>
          <dl class="row mt-2 mb-0">
            <dt class="col-sm-3">Request ID</dt>
            <dd class="col-sm-9 text-break">{{ record.requestId || record.id }}</dd>
            <dt class="col-sm-3">Request status</dt>
            <dd class="col-sm-9"><StatusBadge :status="record.status" /></dd>
            <dt class="col-sm-3">Submitted</dt>
            <dd class="col-sm-9">{{ new Date(record.createdAt).toLocaleString() }}</dd>
          </dl>
        </details>
        <AppButton
          v-if="approvalHistory && !approvalId"
          @click="historyNavigate(historyOffset, record.id)"
          class="align-self-start p-0 mt-3"
          type="submit"
          variant="link"
          label="View approval item"
        />
      </article>
      <DirectoryPager
        v-if="approvalHistory && !approvalId"
        :total="historyTotal"
        :offset="historyOffset"
        :count="pending.length"
        :limit="25"
        label="Decision history pages"
        @page="historyNavigate"
      />
    </section>
    <template v-if="tab === 'admin' && isAdmin && adminLoaded"
      ><nav class="nav nav-tabs mb-3" aria-label="Request configuration sections">
        <button
          class="nav-link"
          :disabled="busy"
          :class="{ active: adminSection === 'policy' }"
          type="button"
          :aria-pressed="adminSection === 'policy'"
          @click="adminSection = 'policy'"
        >
          Request permissions</button
        ><button
          class="nav-link"
          :disabled="busy"
          :class="{ active: adminSection === 'workflows' }"
          type="button"
          :aria-pressed="adminSection === 'workflows'"
          @click="adminSection = 'workflows'"
        >
          Workflows
          <span class="badge rounded-pill text-bg-secondary ms-2">{{
            workflows.length
          }}</span></button
        ><button
          class="nav-link"
          :disabled="busy"
          :class="{ active: adminSection === 'catalog' }"
          type="button"
          :aria-pressed="adminSection === 'catalog'"
          @click="adminSection = 'catalog'"
        >
          Requestable catalog
        </button>
      </nav>
      <section v-show="adminSection === 'policy'" class="card mt-3">
        <div class="p-3 border-bottom">
          <h2 class="fs-5 mb-3">Who can people request access for?</h2>
          <p>
            Set who a signed-in person can select as the recipient of an access request. Requests
            then follow the approval workflow for the selected access.
          </p>
        </div>
        <RecipientRuleEditor
          v-if="advancedDraft"
          :rule="advancedDraft"
          :catalog="filterCatalog"
          :request="request"
          :is-new="!editingRule"
          @apply="applyAdvancedRule"
          @cancel="cancelAdvancedRule"
        />
        <fieldset v-else class="border-0 p-3 p-md-4" :disabled="busy">
          <section class="pb-4 mb-4 border-bottom">
            <h3 class="fs-5 mb-2">Requests for yourself</h3>
            <label class="d-flex align-items-start gap-3 py-3 mb-0">
              <input
                v-model="policy.allowSelf"
                class="form-check-input flex-shrink-0"
                type="checkbox"
              />
              <span
                >Allow people to request access for themselves<small
                  class="d-block text-body-secondary mt-1"
                  >People can select themselves as the person who needs access.</small
                ></span
              >
            </label>
          </section>
          <section class="pb-4 mb-4 border-bottom">
            <label class="form-check mb-3"
              ><input
                class="form-check-input"
                type="checkbox"
                v-model="ownerDelegation"
                :disabled="!ownerDelegation && policy.delegation.length >= 10"
              />Allow accountable owners and owning workgroup members to request access for their
              identities</label
            >
            <h3 class="fs-5 mb-2">Managers requesting for their team</h3>
            <p>Choose which team members a manager can request access for.</p>
            <FormField
              label="Managers can request for"
              as="select"
              v-model="managerScope"
              aria-describedby="manager-example"
              :disabled="managerScope === 'none' && policy.delegation.length >= 10"
              ><option value="none">No team members through this setting</option>
              <option value="direct">Their direct reports</option>
              <option value="hierarchy">
                Everyone below them in the reporting hierarchy
              </option></FormField
            >
            <p id="manager-example" class="bg-body-tertiary rounded p-3 small">
              {{
                managerScope === 'hierarchy'
                  ? 'Example: A manager can request for a direct report and for people who report to that person.'
                  : managerScope === 'direct'
                    ? 'Example: If Alex reports directly to Sam, Sam can request access for Alex.'
                    : 'Managers receive no additional permission here. The other settings on this page still apply.'
              }}
            </p>
          </section>
          <section class="pb-4 mb-4 border-bottom">
            <h3 class="fs-5 mb-2">People requesting for colleagues with matching attributes</h3>
            <p>
              Allow anyone to request for another person when both have the same value for a
              selected identity attribute.
            </p>
            <p class="bg-body-tertiary rounded p-3 small">
              Example: Selecting Department lets anyone in Finance request access for anyone else in
              Finance. They do not need to be a manager.
            </p>
            <p v-if="!attributeRules.length" class="text-body-secondary">
              No attributes selected. Sharing an attribute currently gives no permission to request
              for others.
            </p>
            <div
              v-for="rule in attributeRules"
              :key="String(rule.key)"
              class="d-flex flex-wrap align-items-center justify-content-between gap-3 p-3 mb-2 bg-body-tertiary rounded"
            >
              <span
                ><strong>{{ attributeLabel(rule.key) }}</strong
                ><small class="d-block text-body-secondary mt-1"
                  >People with the same {{ attributeLabel(rule.key) }} value can request for each
                  other.</small
                ></span
              >
              <AppButton
                :aria-label="`Remove ${attributeLabel(rule.key)} permission`"
                @click="removeAttribute(rule.key)"
                label="Remove"
              />
            </div>
            <div class="d-flex flex-column flex-md-row align-items-md-end gap-3 mt-3">
              <FormField
                label="Allow requests between people with the same"
                label-class="form-label d-block flex-grow-1 mb-0"
                as="select"
                v-model="attributeKey"
                :disabled="!availableAttributes.length || policy.delegation.length >= 10"
                ><option value="" disabled>Select an identity attribute…</option>
                <option v-for="item in availableAttributes" :key="item.key" :value="item.key">
                  {{ item.displayName }} ({{ item.key }})
                </option></FormField
              >
              <AppButton
                :disabled="!attributeKey || policy.delegation.length >= 10"
                @click="addAttribute"
                label="Add attribute"
              />
            </div>
            <p v-if="!identityAttributes.length" class="text-body-secondary">
              Create identity attributes in Identity configuration to use this setting.
            </p>
            <p v-else-if="!availableAttributes.length" class="text-body-secondary">
              All available attributes have been added.
            </p>
            <p v-if="policy.delegation.length >= 10" class="text-body-secondary">
              The limit of 10 permission rules has been reached. Remove a rule to add another.
            </p>
            <p class="form-text mt-3">
              A match on any selected attribute is enough. Both people must have a value. Matching
              applies across identity types.
            </p>
          </section>
          <section class="pb-4 mb-4 border-bottom">
            <div class="d-flex flex-wrap align-items-start justify-content-between gap-3 mb-3">
              <div>
                <h3 ref="advancedOverviewTitle" tabindex="-1" class="fs-5 mb-2">
                  Custom permission rules
                </h3>
                <p class="mb-0">
                  Add permission to request for people selected by attributes or related access.
                </p>
              </div>
              <AppButton
                :disabled="policy.delegation.length >= 10"
                @click="editAdvancedRule()"
                label="Add identity rule"
              />
            </div>
            <p class="small text-body-secondary">
              Each rule adds permission alongside the manager and matching-attribute settings. Only
              active people can be recipients. Requests for yourself still follow the self-service
              setting above.
            </p>
            <p v-if="!advancedRules.length" class="text-body-secondary">
              No identity rules configured.
            </p>
            <article
              v-for="(rule, index) in advancedRules"
              :key="index"
              class="border rounded p-3 mb-3"
              :aria-label="`Identity rule ${index + 1}`"
            >
              <div class="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
                <h4 class="fs-6 mb-0">Identity rule {{ index + 1 }}</h4>
                <div class="d-flex gap-2">
                  <AppButton
                    :aria-label="`Edit identity rule ${index + 1}`"
                    @click="editAdvancedRule(rule)"
                    class="btn-sm"
                    label="Edit"
                  />
                  <AppButton
                    :aria-label="`Remove identity rule ${index + 1}`"
                    @click="removeAdvancedRule(rule)"
                    class="btn-sm"
                    variant="outline-danger"
                    label="Remove"
                  />
                </div>
              </div>
              <div class="row align-items-start g-3">
                <div class="col-12 col-md">
                  <div class="small text-body-secondary mb-1">Who may request</div>
                  <p
                    class="mb-0 text-break recipient-scope-summary"
                    :title="ruleSummary(rule.requesterFilter)"
                  >
                    {{ ruleSummary(rule.requesterFilter) }}
                  </p>
                </div>
                <div class="col-auto text-body-secondary small pt-md-4" aria-hidden="true">→</div>
                <div class="col-12 col-md">
                  <div class="small text-body-secondary mb-1">Who they may request for</div>
                  <p
                    class="mb-0 text-break recipient-scope-summary"
                    :title="ruleSummary(rule.recipientFilter)"
                  >
                    {{ ruleSummary(rule.recipientFilter) }}
                  </p>
                </div>
              </div>
            </article>
            <p v-if="policy.delegation.length >= 10" class="small text-body-secondary">
              The limit of 10 permission rules has been reached. Remove a rule to add another.
            </p>
          </section>
          <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mt-3">
            <span role="status">{{ policyDirty ? 'Unsaved changes' : 'All changes saved' }}</span>
            <AppButton
              :disabled="!policyDirty"
              @click="savePolicy"
              variant="primary"
              label="Save request permissions"
            />
          </div>
        </fieldset>
      </section>
      <WorkflowBuilder
        v-show="adminSection === 'workflows'"
        :workflows="workflows"
        :request="request"
        @saved="workflowSaved" />
      <RequestableCatalog
        v-if="adminSection === 'catalog'"
        :workflows="workflows"
        :request="request"
    /></template>
  </section>
</template>

<style scoped>
.recipient-scope-summary {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
