<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import { computed, onMounted, ref, watch } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import { useMutation } from '../../../shared/composables/use-mutation';
import AppDialog from '../../../shared/components/AppDialog.vue';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import IdentityListSelector from '../../../shared/components/IdentityListSelector.vue';
import ReviewerReassignment from '../components/ReviewerReassignment.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import MembershipSelector from '../components/MembershipSelector.vue';
import ReviewEvidence from '../components/ReviewEvidence.vue';
import AccessReviewQueue from './AccessReviewQueue.vue';
import type { Campaign, Item } from '../certification';

const props = defineProps<{ request: ApiRequest; isAdmin: boolean }>();
const campaigns = ref<Campaign[]>([]),
  listOffset = ref(0),
  listTotal = ref(0);
const campaignStatus = ref('all'),
  campaignSearch = ref(''),
  appliedCampaignSearch = ref('');
const selected = ref<Campaign | null>(null),
  items = ref<Item[]>([]);
const offset = ref(0),
  filteredTotal = ref(0),
  total = ref(0),
  pending = ref(0),
  kept = ref(0),
  revoked = ref(0);
const reviewStatus = ref('pending'),
  reviewSearch = ref(''),
  appliedReviewSearch = ref('');
const tab = ref<'reviews' | 'configuration'>('reviews');
const remediation = ref({ total: 0, verified: 0 });
const error = ref(''),
  notice = ref('');
const { busy, run: perform } = useMutation('Unable to update review campaigns', error, notice);
const showCreate = ref(false),
  action = ref<'launch' | 'close' | null>(null),
  closeComment = ref('');
const activeReview = ref<Item | null>(null),
  showReassign = ref(false);
const modalOpen = computed(() => !!activeReview.value || !!action.value);
const reviewIndex = computed(() =>
  items.value.findIndex((item) => item.id === activeReview.value?.id),
);
const applications = ref<{ id: string; name: string }[]>([]),
  types = ref<{ key: string; display_name: string }[]>([]);
const draft = ref({
  name: '',
  applicationId: '',
  identityType: '',
  membershipType: 'all',
  reviewerMode: 'manager',
  dueAt: '',
});
const scopeIdentities = ref<{ id: string; displayName: string }[]>([]);
const scopeRoles = ref<{ id: string; name: string }[]>([]),
  scopeEntitlements = ref<{ id: string; name: string }[]>([]);
watch(
  () => draft.value.applicationId,
  () => {
    scopeRoles.value = [];
    scopeEntitlements.value = [];
    if (!draft.value.applicationId && draft.value.reviewerMode === 'application-owner')
      draft.value.reviewerMode = 'manager';
  },
);
watch(
  () => draft.value.membershipType,
  (kind) => {
    if (kind === 'role') scopeEntitlements.value = [];
    if (kind === 'authorization') scopeRoles.value = [];
  },
);
const date = (value?: string | null) => (value ? new Date(value).toLocaleString() : '—');
const overdue = (campaign: Campaign) =>
  campaign.status === 'active' &&
  (campaign.pending ?? pending.value) > 0 &&
  new Date(campaign.due_at).getTime() < Date.now();
const progress = (count: number, unresolved: number) =>
  count ? Math.round(((count - unresolved) / count) * 100) : 0;
const reviewerPolicy = (campaign: Campaign) =>
  campaign.reviewer_mode === 'application-owner'
    ? 'Application owner'
    : campaign.reviewer_mode === 'identity-owner'
      ? 'Accountable identity owners'
      : 'Identity managers';
function assignedTo(campaign: Campaign) {
  if (campaign.status === 'draft') return `${reviewerPolicy(campaign)} · assigned at launch`;
  const names = campaign.reviewer_names ?? [];
  const remaining = Math.max(0, (campaign.reviewer_count ?? names.length) - names.length);
  return names.length
    ? names.join(', ') + (remaining ? ` and ${remaining} more` : '')
    : 'No reviewers assigned';
}
const needsReviewer = (item: Item) =>
  !item.decision &&
  (item.reviewer_available === false ||
    (item.reviewer_available === undefined &&
      !item.reviewer_workgroup_id &&
      (!item.reviewer_identity_id || item.reviewer_status !== 'active')));
const reviewerLabel = (item: Item) =>
  item.reviewer_workgroup_id
    ? `${item.reviewer_workgroup_name || 'Assigned workgroup'} · Workgroup`
    : item.reviewer_identity_id
      ? item.reviewer_name || 'Assigned reviewer'
      : 'Unassigned';
const membershipLabel = (type: string) =>
  type === 'role'
    ? 'Role memberships'
    : type === 'authorization'
      ? 'Direct entitlements'
      : 'Roles and direct entitlements';
const applicationName = (campaign: Campaign) =>
  campaign.application_name ||
  applications.value.find((app) => app.id === campaign.application_id)?.name ||
  (campaign.application_id ? 'Selected application' : 'All applications');
function reviewApplications(item: Item) {
  const names = [...new Set(item.snapshot.entitlements.map((entry) => entry.application_name))];
  return names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2} more` : '');
}
async function loadList(page = listOffset.value) {
  const query = new URLSearchParams({
    scope: 'all',
    offset: String(page),
    status: campaignStatus.value,
    search: appliedCampaignSearch.value,
  });
  const data = await props.request<{ items: Campaign[]; total: number }>(
    `certification-campaigns?${query}`,
  );
  if (page > 0 && !data.items.length) return loadList(0);
  campaigns.value = data.items;
  listTotal.value = data.total;
  listOffset.value = page;
}
async function loadDetails(id: string, page = 0) {
  const query = new URLSearchParams({
    scope: 'all',
    offset: String(page),
    status: reviewStatus.value,
    search: appliedReviewSearch.value,
  });
  const data = await props.request<{
    campaign: Campaign;
    items: Item[];
    total: number;
    pending: number;
    kept: number;
    revoked: number;
    filtered_total: number;
    remediation: typeof remediation.value;
  }>(`certification-campaigns/${id}?${query}`);
  if (page > 0 && !data.items.length) return loadDetails(id, 0);
  selected.value = data.campaign;
  items.value = data.items;
  total.value = data.total;
  pending.value = data.pending;
  kept.value = data.kept;
  revoked.value = data.revoked;
  filteredTotal.value = data.filtered_total;
  remediation.value = data.remediation;
  offset.value = page;
}
async function refresh() {
  await loadList();
  if (selected.value) await loadDetails(selected.value.id, offset.value);
}
function filterCampaigns() {
  void perform(async () => {
    appliedCampaignSearch.value = campaignSearch.value.trim();
    campaigns.value = [];
    listTotal.value = 0;
    await loadList(0);
  });
}
function filterReviews(status = reviewStatus.value) {
  if (!selected.value) return;
  const id = selected.value.id;
  void perform(async () => {
    reviewStatus.value = status;
    appliedReviewSearch.value = reviewSearch.value.trim();
    items.value = [];
    filteredTotal.value = 0;
    tab.value = 'reviews';
    await loadDetails(id, 0);
  });
}
function openCampaign(campaign: Campaign) {
  void perform(async () => {
    reviewStatus.value = campaign.status === 'active' ? 'pending' : 'all';
    reviewSearch.value = '';
    appliedReviewSearch.value = '';
    await loadDetails(campaign.id);
    tab.value = campaign.status === 'draft' ? 'configuration' : 'reviews';
    showCreate.value = false;
    activeReview.value = null;
    action.value = null;
  });
}
function openReview(item: Item, assign = false) {
  if (busy.value) return;
  error.value = '';
  activeReview.value = item;
  showReassign.value = assign || (needsReviewer(item) && selected.value?.status === 'active');
}
function dismissDialogs() {
  activeReview.value = null;
  action.value = null;
  error.value = '';
}
function beginCreate() {
  selected.value = null;
  showCreate.value = true;
  notice.value = '';
  error.value = '';
}
async function saved(message: string) {
  activeReview.value = null;
  action.value = null;
  notice.value = message;
  try {
    await refresh();
  } catch {
    throw new Error(`${message} Refresh to load the updated campaign.`);
  }
}
function create() {
  void perform(async () => {
    const campaign = await props.request<Campaign>(
      'certification-campaigns',
      {
        ...draft.value,
        applicationId: draft.value.applicationId || undefined,
        identityType: draft.value.identityType || undefined,
        identityIds: scopeIdentities.value.map((item) => item.id),
        roleIds: scopeRoles.value.map((item) => item.id),
        authorizationIds: scopeEntitlements.value.map((item) => item.id),
        dueAt: new Date(draft.value.dueAt).toISOString(),
      },
      'POST',
    );
    selected.value = campaign;
    showCreate.value = false;
    tab.value = 'configuration';
    reviewStatus.value = 'all';
    reviewSearch.value = '';
    appliedReviewSearch.value = '';
    offset.value = 0;
    await saved('Draft created. Check the scope and reviewer policy before launching.');
  });
}
function launch() {
  if (!selected.value) return;
  const id = selected.value.id;
  void perform(async () => {
    await props.request(`certification-campaigns/${id}/launch`, {}, 'POST');
    if (selected.value) selected.value.status = 'active';
    reviewStatus.value = 'pending';
    tab.value = 'reviews';
    await saved('Campaign launched. Reviewers have been notified.');
  });
}
function reassign(body: {
  reviewerIdentityId?: string;
  reviewerWorkgroupId?: string;
  comment: string;
  version: number;
}) {
  const item = activeReview.value;
  if (!selected.value || !item) return;
  const id = selected.value.id;
  void perform(async () => {
    await props.request(`certification-campaigns/${id}/items/${item.id}/reassign`, body, 'POST');
    await saved('Reviewer reassigned and notified.');
  });
}
function close() {
  if (!selected.value) return;
  const id = selected.value.id;
  void perform(async () => {
    await props.request(
      `certification-campaigns/${id}/close`,
      { comment: closeComment.value },
      'POST',
    );
    if (selected.value) selected.value.status = 'closed';
    await saved('Campaign closed. Unanswered reviews remain unresolved; fulfillment continues.');
  });
}
function download() {
  if (!selected.value) return;
  const id = selected.value.id;
  void perform(async () => {
    const data = await props.request<{ csv: string; filename: string }>(
      `certification-campaigns/${id}/export`,
      {},
      'POST',
    );
    const url = URL.createObjectURL(new Blob([data.csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = data.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}
onMounted(
  () =>
    void perform(async () => {
      if (!props.isAdmin) return;
      await loadList();
      const options = await props.request<{
        applications: typeof applications.value;
        identityTypes: typeof types.value;
      }>('certification-campaigns/options');
      applications.value = options.applications;
      types.value = options.identityTypes;
    }),
);
</script>
<template>
  <AccessReviewQueue v-if="!isAdmin" :request="request" />
  <section v-else class="container-fluid px-3 px-lg-4 py-4">
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
      <WorkspaceHeading>
        {{ showCreate ? 'Create review campaign' : selected ? selected.name : 'Review campaigns' }}
      </WorkspaceHeading>
      <div class="d-flex flex-wrap gap-2">
        <AppButton
          v-if="selected || showCreate"
          :disabled="busy"
          @click="
            selected = null;
            showCreate = false;
            error = '';
            notice = '';
          "
          type="submit"
          label="Back to campaigns"
        />
        <AppButton
          v-if="!showCreate"
          :disabled="busy"
          @click="perform(refresh)"
          type="submit"
          label="Refresh"
        />
        <AppButton
          v-if="!selected && !showCreate"
          :disabled="busy"
          @click="beginCreate"
          type="submit"
          variant="primary"
          label="Create campaign"
        />
        <AppButton
          v-if="selected?.status === 'draft'"
          :disabled="busy"
          @click="action = 'launch'"
          type="submit"
          variant="primary"
          label="Launch campaign"
        />
      </div>
    </div>
    <p v-if="error && !modalOpen" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <p v-if="busy && !modalOpen" class="small text-body-secondary" role="status">
      Updating campaigns…
    </p>
    <form v-if="showCreate" @submit.prevent="create">
      <p class="text-body-secondary">
        Choose the access to review, who will review it and when decisions are due. Creating a draft
        does not notify anyone.
      </p>
      <div class="row g-3">
        <section class="col-lg-7">
          <div class="card p-3 p-md-4 h-100">
            <h2 class="fs-5">Campaign and scope</h2>
            <FormField
              label="Campaign name"
              v-model="draft.name"
              :disabled="busy"
              maxlength="120"
              required
              placeholder="e.g. Quarterly payroll review"
            />
            <FormField
              label="Application"
              as="select"
              :disabled="busy"
              v-model="draft.applicationId"
              ><option value="">All applications</option>
              <option v-for="app in applications" :value="app.id" :key="app.id">
                {{ app.name }}
              </option></FormField
            >
            <FormField
              label="Identity type"
              as="select"
              :disabled="busy"
              v-model="draft.identityType"
              ><option value="">All identity types</option>
              <option v-for="type in types" :value="type.key" :key="type.key">
                {{ type.display_name }}
              </option></FormField
            >
            <FormField
              label="Memberships to review"
              as="select"
              v-model="draft.membershipType"
              :disabled="busy"
              ><option value="all">Roles and direct entitlements</option>
              <option value="role">Role memberships</option>
              <option value="authorization">Direct entitlement memberships</option></FormField
            >
            <details class="border rounded p-3 my-3">
              <summary>Filter identities and memberships</summary>
              <p class="small text-body-secondary mt-3">
                Leave selections empty to include all matching identities and memberships.
                Selections are combined with the application and identity type filters.
              </p>
              <IdentityListSelector
                v-model="scopeIdentities"
                :request="request"
                :disabled="busy"
                :max="500"
                label="Select identities to certify"
              />
              <MembershipSelector
                v-if="draft.membershipType !== 'authorization'"
                v-model="scopeRoles"
                kind="role"
                :application-id="draft.applicationId"
                :request="request"
                :disabled="busy"
              />
              <MembershipSelector
                v-if="draft.membershipType !== 'role'"
                v-model="scopeEntitlements"
                kind="authorization"
                :application-id="draft.applicationId"
                :request="request"
                :disabled="busy"
              />
            </details>
          </div>
        </section>
        <section class="col-lg-5">
          <div class="card p-3 p-md-4">
            <h2 class="fs-5">Reviewers and deadline</h2>
            <FormField
              label="Assign reviews to"
              as="select"
              v-model="draft.reviewerMode"
              :disabled="busy"
              ><option value="manager">Identity managers</option>
              <option value="identity-owner">Accountable identity owners</option>
              <option value="application-owner" :disabled="!draft.applicationId">
                Application owner
              </option></FormField
            >
            <p class="small text-body-secondary">
              An individual reviewer is assigned at launch. Missing or inactive reviewers and
              self-review conflicts require reassignment.
            </p>
            <FormField
              label="Deadline (local time)"
              v-model="draft.dueAt"
              type="datetime-local"
              :disabled="busy"
              required
            />
            <div class="border-top pt-3 small">
              <strong>What will be reviewed</strong>
              <p class="mb-0">
                Active direct assignments matching this scope. Automatic-rule assignments are
                excluded. A role is reviewed as a whole, including access to other applications.
              </p>
            </div>
            <AppButton
              :disabled="busy || !draft.name.trim()"
              class="mt-4"
              type="submit"
              variant="primary"
              label="Create draft"
            />
          </div>
        </section>
      </div>
    </form>
    <template v-else-if="selected">
      <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
        <StatusBadge :status="selected.status" /><span
          >{{ applicationName(selected) }} · Due {{ date(selected.due_at) }}</span
        >
        <strong v-if="overdue(selected)" class="text-danger">Overdue</strong>
      </div>
      <div v-if="selected.status !== 'draft'" class="row g-3 mb-3" aria-label="Campaign progress">
        <div class="col-md-4">
          <div class="card p-3 h-100">
            <span class="small text-body-secondary">Review decisions</span
            ><strong class="fs-4">{{ total - pending }} / {{ total }}</strong>
            <div
              class="progress my-2"
              role="progressbar"
              aria-label="Reviews decided"
              :aria-valuenow="total - pending"
              :aria-valuemax="total"
              aria-valuemin="0"
            >
              <div class="progress-bar" :style="{ width: `${progress(total, pending)}%` }"></div>
            </div>
            <button
              class="btn btn-link text-start p-0 align-self-start"
              :disabled="busy"
              @click="
                reviewSearch = '';
                filterReviews('pending');
              "
            >
              {{ pending }} unresolved reviews
            </button>
          </div>
        </div>
        <div class="col-md-4">
          <div class="card p-3 h-100">
            <span class="small text-body-secondary">Reviewer coverage</span
            ><strong class="fs-4" :class="{ 'text-danger': selected.needs_reviewer }"
              >{{ selected.needs_reviewer || 0 }}
              <span class="fs-6 fw-normal">need a reviewer</span></strong
            >
            <AppButton
              v-if="selected.needs_reviewer"
              :disabled="busy"
              @click="
                reviewSearch = '';
                filterReviews('needs-reviewer');
              "
              class="text-start p-0 mt-2 align-self-start"
              type="submit"
              variant="link"
              :label="
                selected.status === 'active' ? 'Resolve assignments' : 'View unresolved assignments'
              "
            />
            <span v-else class="small text-body-secondary mt-2"
              >All unresolved reviews have active reviewers.</span
            >
          </div>
        </div>
        <div class="col-md-4">
          <div class="card p-3 h-100">
            <span class="small text-body-secondary">Application changes</span
            ><strong class="fs-4"
              >{{ remediation.verified }} / {{ remediation.total }}
              <span class="fs-6 fw-normal">verified</span></strong
            >
            <a v-if="remediation.total" href="#fulfillment-admin" class="mt-2"
              >Open access fulfillment</a
            ><span v-else class="small text-body-secondary mt-2"
              >No application operations recorded.</span
            >
            <span class="small text-body-secondary">Tracked separately from review decisions.</span>
          </div>
        </div>
      </div>
      <div class="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
        <nav class="nav nav-pills gap-1" aria-label="Campaign sections">
          <button
            v-if="selected.status !== 'draft'"
            class="nav-link"
            :class="{ active: tab === 'reviews' }"
            :aria-current="tab === 'reviews' ? 'page' : undefined"
            @click="tab = 'reviews'"
          >
            Reviews
          </button>
          <button
            class="nav-link"
            :class="{ active: tab === 'configuration' }"
            :aria-current="tab === 'configuration' ? 'page' : undefined"
            @click="tab = 'configuration'"
          >
            Scope and history
          </button>
        </nav>
        <div class="d-flex gap-2">
          <AppButton
            :disabled="busy"
            @click="download"
            class="btn-sm"
            type="submit"
            label="Export evidence"
          />
          <AppButton
            v-if="selected.status !== 'closed'"
            :disabled="busy"
            @click="
              action = 'close';
              closeComment = '';
            "
            class="btn-sm"
            type="submit"
            label="Close campaign"
          />
        </div>
      </div>
      <section v-if="tab === 'configuration'" class="card p-3 p-md-4">
        <h2 class="fs-5">Campaign scope</h2>
        <dl class="row mb-0">
          <dt class="col-sm-4">Memberships</dt>
          <dd class="col-sm-8">{{ membershipLabel(selected.membership_type) }}</dd>
          <dt class="col-sm-4">Applications</dt>
          <dd class="col-sm-8">{{ applicationName(selected) }}</dd>
          <dt class="col-sm-4">Identity type</dt>
          <dd class="col-sm-8">
            {{
              types.find((type) => type.key === selected?.identity_type)?.display_name ||
              selected.identity_type ||
              'All identity types'
            }}
          </dd>
          <dt class="col-sm-4">Identity selection</dt>
          <dd class="col-sm-8">
            {{
              selected.identity_ids.length
                ? `${selected.identity_ids.length} selected identities`
                : 'All matching identities'
            }}
          </dd>
          <dt class="col-sm-4">Membership selection</dt>
          <dd class="col-sm-8">
            {{
              selected.role_ids.length + selected.authorization_ids.length
                ? `${selected.role_ids.length} selected roles and ${selected.authorization_ids.length} selected entitlements`
                : 'All matching memberships'
            }}
          </dd>
          <dt class="col-sm-4">Reviewer policy</dt>
          <dd class="col-sm-8">{{ reviewerPolicy(selected) }}</dd>
          <dt class="col-sm-4">Assigned to</dt>
          <dd class="col-sm-8">{{ assignedTo(selected) }}</dd>
        </dl>
        <p class="small text-body-secondary mt-3">
          Only the assigned person or an eligible member of the assigned workgroup can decide.
          Administrators can reassign unresolved reviews in active campaigns.
        </p>
        <p v-if="selected.status === 'draft'" class="border-top pt-3 mb-0">
          Ready to launch? Launching captures the matching assignments and notifies reviewers.
          Reviewers certify the whole assignment, including role access across applications.
        </p>
        <div v-if="selected.launched_at || selected.closed_at" class="border-top pt-3 mt-3">
          <h3 class="fs-6">History</h3>
          <p v-if="selected.launched_at">Launched {{ date(selected.launched_at) }}</p>
          <p v-if="selected.closed_at" class="mb-0">
            Closed {{ date(selected.closed_at) }}. {{ selected.close_comment }}
          </p>
        </div>
      </section>
      <section v-else class="card overflow-hidden" aria-label="Review items">
        <div class="p-3 border-bottom">
          <div class="d-flex flex-wrap gap-2 mb-3" role="group" aria-label="Review status">
            <button
              v-for="option in [
                { value: 'all', label: 'All', count: total },
                { value: 'pending', label: 'Unresolved', count: pending },
                {
                  value: 'needs-reviewer',
                  label: 'Needs reviewer',
                  count: selected.needs_reviewer || 0,
                },
                { value: 'keep', label: 'Kept', count: kept },
                { value: 'revoke', label: 'Revoked', count: revoked },
              ]"
              :key="option.value"
              class="btn btn-sm"
              :class="reviewStatus === option.value ? 'btn-primary' : 'btn-outline-secondary'"
              :aria-pressed="reviewStatus === option.value"
              :disabled="busy"
              @click="filterReviews(option.value)"
            >
              {{ option.label }} ({{ option.count }})
            </button>
          </div>
          <form class="d-flex gap-2" role="search" @submit.prevent="filterReviews()">
            <label class="visually-hidden" for="campaign-review-search"
              >Search person, access or reviewer</label
            ><input
              id="campaign-review-search"
              v-model="reviewSearch"
              class="form-control"
              :disabled="busy"
              maxlength="200"
              type="search"
              placeholder="Search person, access or reviewer"
            />
            <AppButton :disabled="busy" type="submit" label="Search" />
            <AppButton
              v-if="appliedReviewSearch"
              :disabled="busy"
              @click="
                reviewSearch = '';
                filterReviews();
              "
              label="Clear"
            />
          </form>
        </div>
        <p
          v-if="selected.status === 'closed' && pending"
          class="small text-body-secondary p-3 mb-0"
        >
          This campaign is closed. {{ pending }} reviews remain unresolved; reassignment and
          decisions are no longer available.
        </p>
        <div class="table-responsive">
          <table v-if="items.length" class="table align-middle mb-0">
            <thead>
              <tr>
                <th scope="col">Person and access</th>
                <th scope="col">Assigned to</th>
                <th scope="col">Decision</th>
                <th scope="col"><span class="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in items" :key="item.id">
                <td class="px-3">
                  <AppButton
                    :disabled="busy"
                    @click="openReview(item)"
                    class="fw-semibold text-start p-0"
                    type="submit"
                    variant="link"
                    :label="item.snapshot.identityName"
                  />
                  <div>{{ item.snapshot.targetName }}</div>
                  <small class="text-body-secondary">{{ reviewApplications(item) }}</small
                  ><span
                    v-if="item.snapshot.entitlements.some((entry) => entry.privileged)"
                    class="badge text-bg-warning ms-2"
                    >Privileged access</span
                  >
                </td>
                <td>
                  <span class="d-inline-flex align-items-center gap-1">
                    <span :class="{ 'text-danger fw-semibold': needsReviewer(item) }">{{
                      reviewerLabel(item)
                    }}</span>
                    <button
                      v-if="
                        selected.status === 'active' &&
                        !item.decision &&
                        (item.reviewer_identity_id || item.reviewer_workgroup_id)
                      "
                      type="button"
                      class="btn btn-sm btn-link text-body-secondary"
                      title="Reassign reviewer"
                      :aria-label="'Reassign review assigned to ' + reviewerLabel(item)"
                      :disabled="busy"
                      @click="openReview(item, true)"
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                        focusable="false"
                      >
                        <path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4" />
                      </svg>
                    </button> </span
                  ><small
                    v-if="needsReviewer(item) && item.reviewer_identity_id"
                    class="d-block text-danger"
                    >No eligible reviewer · needs reassignment</small
                  >
                </td>
                <td><StatusBadge :status="item.decision || 'Unresolved'" /></td>
                <td class="text-end pe-3">
                  <button
                    class="btn btn-sm"
                    :class="
                      needsReviewer(item) && selected.status === 'active'
                        ? 'btn-outline-primary'
                        : 'btn-outline-secondary'
                    "
                    :disabled="busy"
                    @click="openReview(item, needsReviewer(item))"
                  >
                    {{
                      needsReviewer(item) && selected.status === 'active'
                        ? 'Assign reviewer'
                        : 'Details'
                    }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!items.length && !busy && !error" class="text-center text-body-secondary p-4 mb-0">
          {{ total ? 'No reviews match these filters.' : 'This campaign has no captured reviews.' }}
        </p>
        <DirectoryPager
          :total="filteredTotal"
          :offset="offset"
          :count="items.length"
          :disabled="busy"
          label="Campaign review pages"
          @page="perform(() => loadDetails(selected!.id, $event))"
        />
      </section>
    </template>
    <template v-else>
      <p class="text-body-secondary">
        Track decisions, resolve missing reviewers and follow application changes. Campaigns needing
        attention appear first.
      </p>
      <form class="d-flex flex-wrap gap-2 mb-3" role="search" @submit.prevent="filterCampaigns">
        <label class="visually-hidden" for="campaign-status">Campaign status</label
        ><select
          id="campaign-status"
          v-model="campaignStatus"
          class="form-select w-auto"
          :disabled="busy"
          @change="filterCampaigns"
        >
          <option value="all">All campaigns</option>
          <option value="active">Active</option>
          <option value="needs-reviewer">Needs reviewer</option>
          <option value="overdue">Overdue</option>
          <option value="draft">Drafts</option>
          <option value="closed">Closed</option>
        </select>
        <label class="visually-hidden" for="campaign-search"
          >Search campaign, application or reviewer</label
        ><input
          id="campaign-search"
          v-model="campaignSearch"
          class="form-control flex-grow-1 w-auto"
          :disabled="busy"
          type="search"
          maxlength="200"
          placeholder="Search campaign, application or reviewer"
        /><AppButton :disabled="busy" type="submit" label="Search" />
        <AppButton
          v-if="appliedCampaignSearch"
          :disabled="busy"
          @click="
            campaignSearch = '';
            filterCampaigns();
          "
          label="Clear"
        />
      </form>
      <section class="card overflow-hidden" aria-label="Campaigns">
        <div class="table-responsive">
          <table v-if="campaigns.length" class="table align-middle mb-0">
            <thead>
              <tr>
                <th scope="col" class="ps-3">Campaign</th>
                <th scope="col">Assigned to</th>
                <th scope="col">Review progress</th>
                <th scope="col" class="pe-3">Deadline</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="campaign in campaigns" :key="campaign.id">
                <td class="ps-3">
                  <AppButton
                    :disabled="busy"
                    @click="openCampaign(campaign)"
                    class="fw-semibold text-start p-0"
                    type="submit"
                    variant="link"
                    :label="campaign.name"
                  />
                  <div class="small text-body-secondary">{{ applicationName(campaign) }}</div>
                  <StatusBadge :status="campaign.status" /><span
                    v-if="campaign.needs_reviewer"
                    class="small text-danger fw-semibold ms-2"
                    >{{ campaign.needs_reviewer }}
                    {{ campaign.needs_reviewer === 1 ? 'needs' : 'need' }} a reviewer</span
                  >
                </td>
                <td class="small">{{ assignedTo(campaign) }}</td>
                <td>
                  <template v-if="campaign.status !== 'draft'"
                    ><div>
                      {{ (campaign.total || 0) - (campaign.pending || 0) }} /
                      {{ campaign.total || 0 }} decided
                    </div>
                    <div
                      class="progress my-1"
                      role="progressbar"
                      :aria-label="`${campaign.name}: reviews decided`"
                      :aria-valuenow="(campaign.total || 0) - (campaign.pending || 0)"
                      :aria-valuemax="campaign.total || 0"
                      aria-valuemin="0"
                    >
                      <div
                        class="progress-bar"
                        :style="{
                          width: `${progress(campaign.total || 0, campaign.pending || 0)}%`,
                        }"
                      ></div>
                    </div>
                    <small class="text-body-secondary"
                      >{{ campaign.pending || 0 }} unresolved</small
                    ></template
                  ><span v-else class="small text-body-secondary">Not launched</span>
                </td>
                <td class="pe-3">
                  <span>{{ date(campaign.due_at) }}</span
                  ><strong v-if="overdue(campaign)" class="d-block small text-danger"
                    >Overdue</strong
                  >
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p
          v-if="!campaigns.length && !busy && !error"
          class="text-center text-body-secondary p-4 mb-0"
        >
          {{
            campaignStatus !== 'all' || appliedCampaignSearch
              ? 'No campaigns match these filters.'
              : 'Create a campaign to start reviewing existing access.'
          }}
        </p>
        <DirectoryPager
          :total="listTotal"
          :offset="listOffset"
          :count="campaigns.length"
          :disabled="busy"
          label="Campaign pages"
          @page="perform(() => loadList($event))"
        />
      </section>
    </template>
    <AppDialog
      v-if="activeReview"
      :open="!!activeReview"
      title="Review details"
      size="large"
      :busy="busy"
      @close="dismissDialogs"
    >
      <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
      <div class="d-flex justify-content-between gap-2 mb-3">
        <AppButton
          :disabled="busy || reviewIndex <= 0"
          @click="openReview(items[reviewIndex - 1])"
          class="btn-sm"
          type="submit"
          label="Previous review"
        /><AppButton
          :disabled="busy || reviewIndex >= items.length - 1"
          @click="openReview(items[reviewIndex + 1])"
          class="btn-sm"
          type="submit"
          label="Next review"
        />
      </div>
      <h3 class="fs-5">{{ activeReview.snapshot.identityName }}</h3>
      <div class="fw-semibold">{{ activeReview.snapshot.targetName }}</div>
      <p class="small text-body-secondary">{{ reviewApplications(activeReview) }}</p>
      <div class="d-flex flex-wrap gap-3 align-items-center mb-3">
        <StatusBadge :status="activeReview.decision || 'Unresolved'" /><span
          class="d-inline-flex align-items-center gap-1"
          >Assigned to <strong>{{ reviewerLabel(activeReview) }}</strong>
          <button
            v-if="selected?.status === 'active' && !activeReview.decision && !showReassign"
            type="button"
            class="btn btn-sm btn-link text-body-secondary"
            title="Reassign reviewer"
            :aria-label="'Reassign review assigned to ' + reviewerLabel(activeReview)"
            :disabled="busy"
            @click="showReassign = true"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4" />
            </svg></button
        ></span>
      </div>
      <p v-if="needsReviewer(activeReview)" class="alert alert-warning">
        {{
          activeReview.reviewer_workgroup_id
            ? 'The assigned workgroup has no eligible independent reviewers.'
            : activeReview.reviewer_identity_id
              ? 'The assigned reviewer is not eligible to review.'
              : 'No independent reviewer is assigned.'
        }}
        {{
          selected?.status === 'active'
            ? 'Assign an active independent reviewer to continue.'
            : 'This campaign is closed; the review remains unresolved.'
        }}
      </p>
      <p v-if="activeReview.resolution_reason" class="small text-body-secondary">
        {{ activeReview.resolution_reason }}
      </p>
      <template v-if="selected?.status === 'active' && !activeReview.decision">
        <ReviewerReassignment
          v-if="showReassign"
          :key="activeReview.id"
          :request="request"
          :campaign-id="selected.id"
          :item="activeReview"
          :busy="busy"
          @submit="reassign"
          @cancel="showReassign = false"
        />
        <p class="small text-body-secondary">
          Only the assigned person or an eligible member of the assigned workgroup can decide.<a
            v-if="activeReview.can_decide"
            href="#certifications"
            class="ms-1"
            >Open my access reviews</a
          >
        </p>
      </template>
      <p v-if="activeReview.decision" class="small">
        {{ activeReview.decision === 'keep' ? 'Keep' : 'Revoke' }} decided
        {{ date(activeReview.decided_at) }}. {{ activeReview.comment }}
      </p>
      <h4 class="fs-6 mt-3">Included access</h4>
      <p v-if="activeReview.target_type === 'role'" class="small text-body-secondary">
        This review covers the entire role assignment, including access across applications.
      </p>
      <ul>
        <li v-for="entry in activeReview.snapshot.entitlements.slice(0, 5)" :key="entry.id">
          {{ entry.application_name }} · {{ entry.name }}
          <strong v-if="entry.privileged">· Privileged</strong>
        </li>
      </ul>
      <details v-if="activeReview.snapshot.entitlements.length > 5">
        <summary>{{ activeReview.snapshot.entitlements.length - 5 }} more entitlements</summary>
        <ul>
          <li v-for="entry in activeReview.snapshot.entitlements.slice(5)" :key="entry.id">
            {{ entry.application_name }} · {{ entry.name }}
            <strong v-if="entry.privileged">· Privileged</strong>
          </li>
        </ul>
      </details>
      <ReviewEvidence :item="activeReview" is-admin />
    </AppDialog>
    <AppDialog
      v-if="action && selected"
      :open="!!action"
      :title="action === 'launch' ? 'Launch campaign' : 'Close campaign'"
      :busy="busy"
      @close="dismissDialogs"
    >
      <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
      <template v-if="action === 'launch'"
        ><p>
          Launch <strong>{{ selected.name }}</strong
          >?
        </p>
        <p>
          {{ membershipLabel(selected.membership_type) }} · {{ applicationName(selected)
          }}<br />Reviewers: {{ reviewerPolicy(selected) }}<br />Due {{ date(selected.due_at) }}
        </p>
        <p class="small text-body-secondary">
          Launch captures matching assignments and notifies reviewers. Missing reviewers and
          self-review conflicts require reassignment. Role revocation can affect multiple
          applications.
        </p>
        <AppButton
          :disabled="busy"
          @click="launch"
          type="submit"
          variant="primary"
          label="Confirm launch"
      /></template>
      <form v-else @submit.prevent="close">
        <p>
          Close <strong>{{ selected.name }}</strong
          >?
        </p>
        <p>
          <strong>{{ pending }} reviews remain unresolved.</strong> Closing stops decisions and
          reminders. Application changes already requested continue.
        </p>
        <label class="form-label d-block"
          >{{ pending ? 'Closure reason (required)' : 'Closure reason (optional)'
          }}<textarea
            v-model="closeComment"
            class="form-control"
            :disabled="busy"
            :required="pending > 0"
            maxlength="2000"
            rows="3"
          /></label
        ><AppButton
          :disabled="busy || (pending > 0 && !closeComment.trim())"
          type="submit"
          variant="primary"
          label="Confirm closure"
        />
      </form>
    </AppDialog>
  </section>
</template>
