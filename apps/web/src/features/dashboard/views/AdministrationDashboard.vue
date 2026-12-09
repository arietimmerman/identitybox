<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import GovernanceProgress from '../components/GovernanceProgress.vue';
import type { GovernanceSummary } from '../metrics';
import { onMounted, onScopeDispose, ref } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
const props = defineProps<{ request: ApiRequest }>();
type Activity = Record<
  | 'identitiesAdded'
  | 'identitiesInactivated'
  | 'identitiesActivated'
  | 'identitiesRemoved'
  | 'accountsAdded'
  | 'accountsDisabled'
  | 'accountsActivated'
  | 'accountsRemoved'
  | 'unknownPriorState',
  number
>;
type Summary = {
  demoHistory?: boolean;
  governance: GovernanceSummary;
  days: number;
  asOf: string;
  since: string;
  previousSince: string;
  inventory: {
    identities: number;
    activeIdentities: number;
    accounts: number;
    activeAccounts: number;
    applications: number;
    roles: number;
  };
  attention: Record<
    | 'pendingApprovals'
    | 'overdueReviews'
    | 'failedProvisioning'
    | 'uncorrelatedAccounts'
    | 'accountsForInactiveIdentities',
    number
  >;
  current: Activity;
  previous: Activity;
};
const days = ref(7),
  busy = ref(false),
  error = ref(''),
  data = ref<Summary>();
let generation = 0;
const number = (value: number) => value.toLocaleString();
const date = (value: string) => new Date(value).toLocaleString();
const activityGroups = [
  {
    title: 'Identity changes',
    href: '#history?type=identities',
    metrics: [
      { key: 'identitiesAdded', label: 'Added' },
      { key: 'identitiesInactivated', label: 'Inactivated' },
      { key: 'identitiesActivated', label: 'Activated / reactivated' },
      { key: 'identitiesRemoved', label: 'Deleted' },
    ],
  },
  {
    title: 'Account changes',
    href: '#history?type=accounts',
    metrics: [
      { key: 'accountsAdded', label: 'Added to inventory' },
      { key: 'accountsDisabled', label: 'Disabled' },
      { key: 'accountsActivated', label: 'Enabled / reactivated' },
      { key: 'accountsRemoved', label: 'Removed' },
    ],
  },
] as const;
const attention = [
  {
    key: 'pendingApprovals',
    label: 'Pending approval work items',
    note: 'Assigned approval steps awaiting a decision.',
    href: '#request-insight?status=pending',
    action: 'Inspect requests',
    urgent: false,
  },
  {
    key: 'overdueReviews',
    label: 'Overdue access reviews',
    note: 'Undecided items in active campaigns past their due date.',
    href: '#certification-campaigns',
    action: 'View campaigns',
    urgent: true,
  },
  {
    key: 'failedProvisioning',
    label: 'Failed provisioning operations',
    note: 'Operations whose current execution status is failed.',
    href: '#fulfillment-admin',
    action: 'Inspect fulfillment',
    urgent: true,
  },
  {
    key: 'accountsForInactiveIdentities',
    label: 'Active accounts for non-active identities',
    note: 'Review whether these accounts should still be enabled.',
    href: '#accounts',
    action: 'Inspect accounts',
    urgent: true,
  },
  {
    key: 'uncorrelatedAccounts',
    label: 'Active accounts without an identity',
    note: 'Includes service and shared accounts; not all require a person.',
    href: '#accounts?correlation=unlinked&status=active',
    action: 'Review correlation',
    urgent: false,
  },
] as const;
async function load() {
  const current = ++generation;
  busy.value = true;
  error.value = '';
  data.value = undefined;
  try {
    const response = await props.request<Summary>(`administration-dashboard?days=${days.value}`);
    if (current === generation) data.value = response;
  } catch (e) {
    if (current === generation)
      error.value = e instanceof Error ? e.message : 'Unable to load dashboard';
  } finally {
    if (current === generation) busy.value = false;
  }
}
onMounted(load);
onScopeDispose(() => generation++);
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4" :aria-busy="busy">
    <div class="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-4">
      <div>
        <WorkspaceHeading>Administration dashboard</WorkspaceHeading>
        <p class="text-body-secondary mb-0">
          Identity activity, access inventory and work that needs attention.
        </p>
      </div>
      <div class="d-flex align-items-end gap-2">
        <label class="form-label mb-0 small"
          >Activity period<select v-model.number="days" class="form-select" @change="load">
            <option :value="7">Last 7 days</option>
            <option :value="30">Last 30 days</option>
          </select></label
        >
        <AppButton :disabled="busy" @click="load" type="submit" label="Refresh" />
      </div>
    </div>
    <div v-if="error" class="alert alert-danger" role="alert">
      {{ error }} <AppButton @click="load" type="submit" variant="link" label="Retry" />
    </div>
    <p v-if="busy" role="status">Loading dashboard…</p>
    <template v-if="data">
      <p v-if="data.demoHistory" class="alert alert-info small">
        Demo scenario: seeded activity dates and historical trends are simulated. Current inventory
        and new metric collections use this tenant’s actual data.
      </p>
      <div class="d-flex flex-wrap gap-2 justify-content-between small text-body-secondary mb-3">
        <span>Current inventory</span><span>As of {{ date(data.asOf) }}</span>
      </div>
      <div class="row g-3 mb-4">
        <div class="col-6 col-xl-3">
          <a href="#identities" class="card h-100 p-3 text-decoration-none text-body"
            ><span class="text-body-secondary">Identities</span
            ><strong class="fs-2">{{ number(data.inventory.identities) }}</strong
            ><small class="text-body-secondary"
              >{{ number(data.inventory.activeIdentities) }} active</small
            ></a
          >
        </div>
        <div class="col-6 col-xl-3">
          <a href="#accounts" class="card h-100 p-3 text-decoration-none text-body"
            ><span class="text-body-secondary">Accounts</span
            ><strong class="fs-2">{{ number(data.inventory.accounts) }}</strong
            ><small class="text-body-secondary"
              >{{ number(data.inventory.activeAccounts) }} active · excludes deleted</small
            ></a
          >
        </div>
        <div class="col-6 col-xl-3">
          <a href="#applications" class="card h-100 p-3 text-decoration-none text-body"
            ><span class="text-body-secondary">Applications</span
            ><strong class="fs-2">{{ number(data.inventory.applications) }}</strong
            ><small class="text-body-secondary">Configured applications</small></a
          >
        </div>
        <div class="col-6 col-xl-3">
          <a href="#roles" class="card h-100 p-3 text-decoration-none text-body"
            ><span class="text-body-secondary">Active roles</span
            ><strong class="fs-2">{{ number(data.inventory.roles) }}</strong
            ><small class="text-body-secondary">Business and technical roles</small></a
          >
        </div>
      </div>
      <GovernanceProgress v-if="data.governance" :summary="data.governance" :as-of="data.asOf" />
      <h2 class="fs-5">Changes in the last {{ data.days }} days</h2>
      <p class="small text-body-secondary">
        {{ date(data.since) }} – {{ date(data.asOf) }} · Compared with the preceding
        {{ data.days }} days.
      </p>
      <div class="row g-3 mb-3">
        <div v-for="group in activityGroups" :key="group.title" class="col-12 col-xl-6">
          <section class="card h-100 p-3">
            <div class="d-flex justify-content-between align-items-center gap-2 mb-3">
              <h3 class="fs-6 mb-0">{{ group.title }}</h3>
              <a :href="group.href" class="small">Browse history</a>
            </div>
            <dl class="row g-3 mb-0">
              <div v-for="metric in group.metrics" :key="metric.key" class="col-6">
                <dt class="small fw-normal text-body-secondary">{{ metric.label }}</dt>
                <dd class="mb-0">
                  <strong class="fs-2">{{ number(data.current[metric.key]) }}</strong
                  ><small class="d-block text-body-secondary"
                    >Previous: {{ number(data.previous[metric.key]) }}</small
                  >
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
      <p class="small text-body-secondary">
        Recorded changes in Limosa Identitybox, not proof of target-system provisioning. Counts are
        distinct records per metric; a record can appear in multiple metrics.
      </p>
      <details class="small text-body-secondary mb-4">
        <summary>How these numbers are counted</summary>
        <p class="mt-2">
          Additions include imported records. Identity inactivations mean entering the inactive
          status; activations mean entering active from another known status. Account removals
          include entering deleted status or deleting the record, without counting a later deletion
          of an already-deleted account again. Disabled accounts are separate from removed accounts.
        </p>
        <p>
          Only changes captured by object history are counted. Changes before history recording
          began are unavailable. Status changes with no recorded prior state are excluded. Each
          metric counts an object once per period, so the figures are not a net inventory balance.
        </p>
      </details>
      <p
        v-if="data.current.unknownPriorState || data.previous.unknownPriorState"
        class="alert alert-warning small"
        role="status"
      >
        Some updates have no recorded prior status ({{
          number(data.current.unknownPriorState)
        }}
        this period, {{ number(data.previous.unknownPriorState) }} previously). Status-change counts
        may be incomplete.
      </p>
      <section class="card">
        <div class="p-3 border-bottom">
          <h2 class="fs-5 mb-1">Needs attention</h2>
          <p class="small text-body-secondary mb-0">
            Current outstanding work and account hygiene, independent of the activity period.
          </p>
        </div>
        <ul class="list-group list-group-flush">
          <li
            v-for="metric in attention"
            :key="metric.key"
            class="list-group-item d-flex flex-wrap align-items-center gap-3 p-3"
          >
            <strong
              class="fs-4"
              :class="metric.urgent && data.attention[metric.key] ? 'text-danger' : 'text-body'"
              >{{ number(data.attention[metric.key]) }}</strong
            >
            <div class="flex-grow-1">
              <span class="fw-semibold">{{ metric.label }}</span
              ><small class="d-block text-body-secondary">{{ metric.note }}</small>
            </div>
            <a :href="metric.href" class="small">{{ metric.action }}</a>
          </li>
        </ul>
      </section>
    </template>
  </section>
</template>
