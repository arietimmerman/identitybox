<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import { renderWorkflowText } from '../../../../../api/src/contracts/workflow-variables';
import { formAnswerLabel } from '../workflow';
import AppButton from '../../../shared/components/AppButton.vue';
import { useAsyncResource } from '../../../shared/composables/use-async-resource';
import FormField from '../../../shared/components/FormField.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { computed, onMounted, onUnmounted, ref } from 'vue';
import RequestItemSummary from '../components/RequestItemSummary.vue';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import { empty, initial, type Filter, type Results } from '../../../shared/query-model';
import { stepState, type InsightItem } from '../insight';
const props = defineProps<{
  request: ApiRequest;
}>();
type Detail = {
  id: string;
  requesterName?: string;
  requesterEmail?: string | null;
  requesterIdentityId: string;
  createdAt: string;
  action: string;
  status: string;
  comment?: string;
  items: InsightItem[];
  referenceNames: Record<string, string>;
};
const search = ref(''),
  status = ref(''),
  action = ref(''),
  offset = ref(0);
const resource = useAsyncResource<{ result?: Results; detail?: Detail }>(
  'Unable to load access requests',
);
const { busy, error } = resource;
const result = computed(() => resource.data.value?.result),
  detail = computed(() => resource.data.value?.detail);
const awaiting = (item: InsightItem) => item.approvals.filter((a) => a.status === 'pending');
const completedItems = computed(
  () => detail.value?.items.filter((item) => item.status !== 'pending').length ?? 0,
);
const operations = computed(() => detail.value?.items.flatMap((item) => item.fulfillment) ?? []);
const verified = computed(
  () => operations.value.filter((operation) => operation.fulfillment === 'verified').length,
);
function clearFilters() {
  search.value = '';
  status.value = '';
  action.value = '';
  navigate();
}
const date = (value?: string | null) => (value ? new Date(value).toLocaleString() : '—');
function readHash() {
  const query = new URLSearchParams(location.hash.split('?')[1] ?? '');
  search.value = query.get('search') ?? '';
  status.value = query.get('status') ?? '';
  action.value = query.get('action') ?? '';
  const page = Number(query.get('offset') ?? 0);
  offset.value = Number.isSafeInteger(page) && page >= 0 ? page : 0;
  return query.get('id');
}
function navigate(id?: string, page = 0) {
  const query = new URLSearchParams();
  if (search.value) query.set('search', search.value);
  if (status.value) query.set('status', status.value);
  if (action.value) query.set('action', action.value);
  if (page) query.set('offset', String(page));
  if (id) query.set('id', id);
  const hash = '#request-insight' + (query.size ? '?' + query : '');
  if (location.hash === hash) void load();
  else location.hash = hash;
}
async function load() {
  const id = readHash();
  resource.data.value = undefined;
  await resource.load(async () => {
    if (id) {
      const response = await props.request<Detail>(
        `access-request-admin/requests/${encodeURIComponent(id)}`,
      );
      return { detail: response };
    } else {
      const definition = initial('requestItems');
      definition.columns = [
        'id',
        'requestId',
        'requesterName',
        'requesterEmail',
        'recipientName',
        'recipientEmail',
        'targetName',
        'applicationName',
        'targetType',
        'action',
        'status',
        'detail.status',
        'detail.createdAt',
        'detail.comment',
      ];
      definition.detail = { path: 'request', filter: empty() };
      const children: Filter[] = [];
      if (status.value)
        children.push({
          kind: 'relation',
          relation: 'request',
          mode: 'any',
          filter: { kind: 'condition', field: 'status', op: 'eq', value: status.value },
        });
      if (action.value)
        children.push({ kind: 'condition', field: 'action', op: 'eq', value: action.value });
      if (search.value.trim()) {
        const match = (field: string): Filter => ({
          kind: 'condition',
          field,
          op: 'contains',
          value: search.value.trim(),
        });
        children.push({
          kind: 'any',
          children: [
            'requestId',
            'requesterName',
            'requesterEmail',
            'recipientName',
            'recipientEmail',
            'targetName',
            'applicationName',
          ].map(match),
        });
      }
      definition.filter = { kind: 'all', children };
      definition.order = [
        { field: 'detail.createdAt', direction: 'DESC' },
        { field: 'id', direction: 'DESC' },
      ];
      const response = await props.request<Results>('reporting/query', {
        definition,
        offset: offset.value,
        limit: 25,
      });
      return { result: response };
    }
  });
}

onMounted(() => {
  window.addEventListener('hashchange', load);
  void load();
});
onUnmounted(() => {
  window.removeEventListener('hashchange', load);
});
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4" :aria-busy="busy">
    <div class="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-4">
      <div>
        <WorkspaceHeading>Access requests</WorkspaceHeading>
        <p class="text-body-secondary mb-0">
          Inspect requests, approval decisions and workflow progress across your tenant.
        </p>
      </div>
      <div class="d-flex gap-2">
        <a v-if="!detail" class="btn btn-outline-secondary btn-sm" href="#access-request-admin"
          >Request configuration</a
        >
        <a class="btn btn-outline-secondary btn-sm" href="#reports?dataset=accessRequests"
          >Search &amp; reports</a
        ><AppButton :disabled="busy" @click="load" type="submit" label="Refresh" />
      </div>
    </div>
    <div v-if="error" class="alert alert-danger" role="alert">{{ error }}</div>
    <p v-if="busy" role="status">Loading requests…</p>
    <template v-if="!detail">
      <form
        class="card card-body d-flex flex-row flex-wrap align-items-end gap-3 mb-3"
        @submit.prevent="navigate()"
      >
        <FormField
          label="Search requests"
          label-class="form-label flex-grow-1 mb-0"
          v-model="search"
          placeholder="Request ID, name, email or access"
        />
        <FormField label="Request status" label-class="form-label mb-0" as="select" v-model="status"
          ><option value="">All statuses</option>
          <option v-for="s in ['pending', 'approved', 'rejected', 'cancelled', 'partial']" :key="s">
            {{ s }}
          </option></FormField
        >
        <FormField label="Action" label-class="form-label mb-0" as="select" v-model="action"
          ><option value="">All actions</option>
          <option value="grant">Grant</option>
          <option value="remove">Remove</option></FormField
        >
        <AppButton :disabled="busy" type="submit" variant="primary" label="Search" />
        <AppButton
          v-if="search || status || action"
          :disabled="busy"
          @click="clearFilters"
          label="Clear filters"
        />
      </form>
      <div v-if="result" class="card">
        <p class="small text-body-secondary px-3 pt-3 mb-2">
          {{ result.total }} requested access items · One recipient and access item per row
        </p>
        <div class="table-responsive">
          <table class="table align-middle mb-0">
            <thead>
              <tr>
                <th scope="col" class="ps-3">Requested for</th>
                <th scope="col">Requested access</th>
                <th scope="col">Requested by</th>
                <th scope="col">Approval status</th>
                <th scope="col">Submitted</th>
                <th scope="col"><span class="visually-hidden">Request details</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in result.items" :key="row.id">
                <td class="ps-3">
                  <AppButton
                    :disabled="busy"
                    @click="navigate(String(row.values.requestId), offset)"
                    class="p-0 fw-semibold text-start"
                    type="submit"
                    variant="link"
                    :label="row.values.recipientName || 'Unknown identity'"
                  /><small v-if="row.values.recipientEmail" class="d-block text-body-secondary">{{
                    row.values.recipientEmail
                  }}</small>
                </td>
                <td>
                  <strong>{{ row.values.targetName || 'Unavailable access' }}</strong
                  ><small class="d-block text-body-secondary">{{
                    row.values.targetType === 'role'
                      ? 'Role'
                      : row.values.applicationName
                        ? `Application entitlement · ${row.values.applicationName}`
                        : 'Application entitlement'
                  }}</small>
                  <span
                    class="badge mt-1"
                    :class="row.values.action === 'remove' ? 'text-bg-warning' : 'text-bg-primary'"
                    >{{ row.values.action === 'remove' ? 'Remove access' : 'Grant access' }}</span
                  >
                </td>
                <td>
                  <strong>{{ row.values.requesterName || 'Unknown identity' }}</strong
                  ><small v-if="row.values.requesterEmail" class="d-block text-body-secondary">{{
                    row.values.requesterEmail
                  }}</small>
                </td>
                <td><StatusBadge :status="String(row.values.status)" /></td>
                <td class="small text-body-secondary">
                  {{ date(String(row.values['detail.createdAt'])) }}
                </td>
                <td>
                  <AppButton
                    :aria-label="`View request for ${row.values.recipientName || 'Unknown identity'}: ${row.values.targetName || 'Unavailable access'}`"
                    @click="navigate(String(row.values.requestId), offset)"
                    class="btn-sm text-nowrap"
                    type="submit"
                    label="View request"
                  />
                </td>
              </tr>
              <tr v-if="!result.items.length">
                <td colspan="6" class="text-center text-body-secondary py-5">
                  No matching access requests.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <DirectoryPager
          :total="result.total"
          :offset="offset"
          :count="result.items.length"
          :limit="25"
          :disabled="busy"
          @page="navigate(undefined, $event)"
        />
      </div>
    </template>
    <template v-else>
      <AppButton
        @click="navigate(undefined, offset)"
        class="mb-3"
        type="submit"
        label="Back to requests"
      />
      <div class="d-flex flex-wrap align-items-center gap-3 mb-3">
        <h2 class="fs-4 mb-0">Request details</h2>
        <span class="small">Request status <StatusBadge :status="detail.status" /></span>
        <span class="small text-body-secondary">Submitted {{ date(detail.createdAt) }}</span>
      </div>
      <div class="row g-3 mb-3">
        <div class="col-md-4">
          <section class="card h-100 p-3">
            <div class="small text-body-secondary">Requested access</div>
            <strong class="fs-4">{{ detail.items.length }} items</strong
            ><span class="small"
              >Requested by {{ detail.requesterName || 'Unknown identity' }}</span
            >
          </section>
        </div>
        <div class="col-md-4">
          <section class="card h-100 p-3">
            <div class="small text-body-secondary">Approval progress</div>
            <strong class="fs-4">{{ completedItems }} / {{ detail.items.length }} resolved</strong
            ><span class="small"
              >{{ detail.items.length - completedItems }} awaiting a workflow outcome</span
            >
          </section>
        </div>
        <div class="col-md-4">
          <section class="card h-100 p-3">
            <div class="small text-body-secondary">Application changes</div>
            <strong class="fs-4">{{ verified }} / {{ operations.length }} verified</strong
            ><span class="small">Tracked separately from approval decisions</span>
          </section>
        </div>
      </div>
      <article v-for="item in detail.items" :key="item.id" class="card p-3 p-md-4 mb-3">
        <RequestItemSummary :item="item" :requester="detail" />
        <p v-if="detail.comment" class="bg-body-tertiary rounded p-3 text-break">
          <span class="d-block small text-body-secondary mb-1">Request comment</span
          >{{ detail.comment }}
        </p>
        <p v-if="item.reason"><strong>Decision reason:</strong> {{ item.reason }}</p>
        <div class="row g-3 mt-1">
          <section class="col-md-7" aria-label="Current approval progress">
            <h3 class="fs-6">Approval progress</h3>
            <p v-if="item.status === 'pending'" class="small mb-2">
              Step {{ item.currentStep + 1 }} of {{ item.workflowSteps.length }}
            </p>
            <div v-if="awaiting(item).length">
              <div class="small text-body-secondary mb-1">Awaiting a decision from</div>
              <div class="d-flex flex-wrap gap-2">
                <span
                  v-for="approver in awaiting(item)"
                  :key="approver.id"
                  class="badge text-bg-light border"
                >
                  {{ approver.approverName || 'Assigned approver' }}</span
                >
              </div>
            </div>
            <p v-else class="small text-body-secondary mb-0">
              {{
                item.status === 'pending'
                  ? 'The workflow has no active approver. Inspect its steps below.'
                  : 'No further approval is pending for this item.'
              }}
            </p>
          </section>
          <section class="col-md-5" aria-label="Application change status">
            <h3 class="fs-6">Application changes</h3>
            <p
              v-if="item.fulfillment.some((operation) => operation.error)"
              class="small text-danger mb-1"
            >
              A provisioning operation needs attention.
            </p>
            <p class="small mb-1">
              {{
                item.fulfillment.filter((operation) => operation.fulfillment === 'verified').length
              }}
              of {{ item.fulfillment.length }} operations verified
            </p>
            <p v-if="item.fulfillmentNote" class="small text-body-secondary mb-0">
              {{ item.fulfillmentNote }}
            </p>
          </section>
        </div>
        <details class="border-top pt-3 mt-3">
          <summary>Approval history and workflow</summary>
          <p class="small text-body-secondary mt-3">
            Approval records describe decisions, not provisioning outcomes. Future approvers are
            resolved when their step starts.
          </p>
          <ol class="list-unstyled mb-0">
            <li
              v-for="(step, index) in item.workflowSteps"
              :key="index"
              class="border rounded p-3 mt-3"
            >
              <h3 class="fs-6">
                Step {{ index + 1 }} ·
                {{
                  step.type === 'approval'
                    ? 'Approval'
                    : step.type === 'form'
                      ? 'Form'
                      : 'Notification'
                }}
                ·
                {{ stepState(item, index) }}
              </h3>
              <p v-if="step.type === 'approval'" class="small text-body-secondary">
                {{
                  step.mode === 'serial'
                    ? 'Sequential approvers'
                    : step.parallelPolicy === 'first'
                      ? 'Parallel · first response decides'
                      : 'Parallel · all must approve'
                }}
              </p>
              <p v-else-if="step.type === 'notification'" class="small">
                {{ step.title || 'Workflow notification' }}
              </p>
              <div v-if="step.type === 'form'">
                <strong>{{
                  renderWorkflowText(step.form.title, item.formResponses ?? {}, 200)
                }}</strong>
                <dl v-if="item.formResponses?.[step.form.key]" class="mt-2">
                  <template v-for="field in step.form.fields" :key="field.key"
                    ><dt>{{ renderWorkflowText(field.label, item.formResponses ?? {}, 500) }}</dt>
                    <dd>
                      {{ formAnswerLabel(item.formResponses[step.form.key].answers[field.key]) }}
                    </dd></template
                  >
                </dl>
              </div>
              <template v-if="step.type === 'notification'">
                <p v-if="step.message" class="small text-break">{{ step.message }}</p>
                <ul class="small mb-0">
                  <li v-for="(recipient, n) in step.recipients" :key="n">
                    {{
                      recipient.type === 'identity'
                        ? detail.referenceNames[recipient.identityId!] || recipient.identityId
                        : recipient.type === 'workgroup'
                          ? `Workgroup ${detail.referenceNames[recipient.workgroupId!] || recipient.workgroupId}`
                          : recipient.type === 'subject'
                            ? 'Recipient'
                            : recipient.type === 'requester'
                              ? 'Requester'
                              : 'Approvers'
                    }}
                  </li>
                </ul>
              </template>
              <div
                v-for="approval in item.approvals.filter((a) => a.stepIndex === index)"
                :key="approval.id"
                class="border-top pt-2 mt-2"
              >
                <strong>{{ approval.approverName || approval.approverIdentityId }}</strong> ·
                <StatusBadge :status="approval.status" />
                <span v-if="approval.status === 'waiting'" class="small">
                  · Awaiting earlier approver</span
                >
                <span v-if="approval.decidedAt" class="small">
                  · {{ date(approval.decidedAt) }}</span
                >
                <a
                  v-if="approval.id"
                  class="d-block small mt-2"
                  :href="`#access-approvals?id=${encodeURIComponent(approval.id)}`"
                  >View approval item</a
                >
                <p v-if="approval.comment" class="mt-2 mb-0 text-break">{{ approval.comment }}</p>
              </div>
              <ul
                v-if="
                  step.type === 'approval' && !item.approvals.some((a) => a.stepIndex === index)
                "
                class="small mb-0"
              >
                <li v-for="(approver, n) in step.approvers" :key="n">
                  {{
                    approver.type === 'manager'
                      ? 'Recipient’s manager'
                      : approver.type === 'targetOwner'
                        ? 'Access owner'
                        : approver.type === 'workgroup'
                          ? `Workgroup ${detail.referenceNames[approver.workgroupId!] || approver.workgroupId}`
                          : detail.referenceNames[approver.identityId!] ||
                            `Identity ${approver.identityId}`
                  }}
                </li>
              </ul>
            </li>
          </ol>
        </details>
        <details class="border-top pt-3 mt-3">
          <summary>Fulfillment details ({{ item.fulfillment.length }})</summary>
          <p v-if="item.fulfillmentNote">{{ item.fulfillmentNote }}</p>
          <p v-if="!item.fulfillment.length" class="small text-body-secondary mb-0">
            No provisioning operations recorded.
          </p>
          <div
            v-for="operation in item.fulfillment"
            :key="operation.id"
            class="border-top pt-2 mt-2"
          >
            <a :href="`#fulfillment-admin/${encodeURIComponent(operation.id)}`"
              >Operation {{ operation.id }}</a
            >
            · {{ operation.status }} · {{ operation.fulfillment }}
            <p v-if="operation.error" class="text-danger">{{ operation.error }}</p>
            <p v-if="operation.verifiedAt" class="small">
              Verified {{ date(operation.verifiedAt) }}
            </p>
            <p v-if="operation.attestedAt" class="small">
              Attested {{ date(operation.attestedAt) }}
            </p>
          </div>
        </details>
        <details class="small text-body-secondary border-top pt-3 mt-3">
          <summary>Technical details</summary>
          <p class="mt-2 text-break">Request ID: {{ detail.id }}</p>
          <p class="small text-body-secondary mt-2">
            Item {{ item.id }} · Workflow
            {{ detail.referenceNames[item.workflowId] || item.workflowId }}
          </p>
        </details>
      </article>
    </template>
  </section>
</template>
