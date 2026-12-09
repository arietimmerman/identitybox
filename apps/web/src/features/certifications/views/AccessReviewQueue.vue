<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import WorkQueueTabs from '../../../shared/components/WorkQueueTabs.vue';
import WorkQueueLayout from '../../../shared/components/WorkQueueLayout.vue';
import { computed, nextTick, onMounted, onScopeDispose, reactive, ref } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import { useMutation } from '../../../shared/composables/use-mutation';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import ReviewerReassignment from '../components/ReviewerReassignment.vue';
import ReviewEvidence from '../components/ReviewEvidence.vue';
import type { ReviewQueueItem } from '../certification';

const props = defineProps<{ request: ApiRequest }>();
type Queue = {
  items: ReviewQueueItem[];
  total: number;
  pending: number;
  offset: number;
  limit: number;
};
const items = ref<ReviewQueueItem[]>([]);
const selectedId = ref('');
const selected = computed(() => items.value.find((item) => item.id === selectedId.value));
const selectedIndex = computed(() => items.value.findIndex((item) => item.id === selectedId.value));
const total = ref(0),
  pending = ref(0),
  offset = ref(0),
  limit = ref(20);
const status = ref<'pending' | 'reviewed'>('pending');
const search = ref(''),
  appliedSearch = ref('');
const error = ref(''),
  notice = ref(''),
  loaded = ref(false);
const showList = ref(false),
  confirmRevoke = ref(false),
  showReassign = ref(false);
const heading = ref<HTMLElement | null>(null);
const decisionCooldown = ref(false);
let cooldownTimer: ReturnType<typeof setTimeout> | undefined;
onScopeDispose(() => clearTimeout(cooldownTimer));
const drafts = reactive<Record<string, string>>({});
const comment = computed({
  get: () => drafts[selectedId.value] ?? '',
  set: (value: string) => {
    drafts[selectedId.value] = value;
  },
});
const { busy, run } = useMutation('Unable to load access reviews. Try refreshing.', error);
const date = (value: string) => new Date(value).toLocaleDateString();
const applications = (item: ReviewQueueItem) => [
  ...new Set(item.snapshot.entitlements.map((e) => e.application_name)),
];
function applicationSummary(item: ReviewQueueItem) {
  const names = applications(item);
  return names.length
    ? names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2} more` : '')
    : 'No application entitlements';
}
const privileged = (item: ReviewQueueItem) => item.snapshot.entitlements.some((e) => e.privileged);
const overdue = (item: ReviewQueueItem) =>
  !item.decision && new Date(item.due_at).getTime() < Date.now();
async function focusReview() {
  await nextTick();
  heading.value?.focus({ preventScroll: true });
  heading.value?.scrollIntoView?.({ block: 'nearest' });
}
function select(item: ReviewQueueItem, focus = true) {
  selectedId.value = item.id;
  showReassign.value = false;
  confirmRevoke.value = false;
  showList.value = false;
  if (focus) void focusReview();
}
async function load(page = 0, index = 0, preserveId = '') {
  const query = new URLSearchParams({
    status: status.value,
    search: appliedSearch.value,
    offset: String(page),
  });
  const data = await props.request<Queue>(`certification-campaigns/reviews?${query}`);
  // Decisions and concurrent reviewers can shrink a page. Return to the first remaining review.
  if (page > 0 && !data.items.length) return load(0);
  items.value = data.items;
  total.value = data.total;
  pending.value = data.pending;
  offset.value = data.offset;
  limit.value = data.limit;
  loaded.value = true;
  const next =
    data.items.find((item) => item.id === preserveId) ?? data.items[index] ?? data.items[0];
  if (next) select(next, false);
  else selectedId.value = '';
  confirmRevoke.value = false;
}
function refresh() {
  void run(() => load(offset.value, selectedIndex.value, selectedId.value));
}
function filter(nextStatus = status.value, clearSearch = false) {
  void run(async () => {
    status.value = nextStatus;
    if (clearSearch) search.value = '';
    appliedSearch.value = search.value.trim();
    selectedId.value = '';
    items.value = [];
    loaded.value = false;
    notice.value = '';
    await load();
  });
}
function page(value: number) {
  void run(async () => {
    await load(value);
    await focusReview();
  });
}
function move(direction: -1 | 1) {
  if (busy.value || !selected.value) return;
  const index = selectedIndex.value + direction;
  if (index >= 0 && index < items.value.length) select(items.value[index]);
  else if (direction === 1 && offset.value + items.value.length < total.value)
    page(offset.value + limit.value);
  else if (direction === -1 && offset.value > 0) {
    void run(async () => {
      await load(Math.max(0, offset.value - limit.value), limit.value - 1);
      await focusReview();
    });
  } else if (direction === 1 && total.value > 1) page(0);
}
function reassign(body: {
  reviewerIdentityId?: string;
  reviewerWorkgroupId?: string;
  comment: string;
  version: number;
}) {
  const item = selected.value;
  if (busy.value || !item?.can_decide || item.decision || item.campaign_status !== 'active') return;
  const index = selectedIndex.value;
  void run(async () => {
    notice.value = '';
    await props.request(
      `certification-campaigns/${item.campaign_id}/items/${item.id}/reassign`,
      body,
      'POST',
    );
    delete drafts[item.id];
    showReassign.value = false;
    confirmRevoke.value = false;
    notice.value = 'Review reassigned. The new reviewer has been notified.';
    await load(offset.value, index);
    await focusReview();
  });
}
function decide(decision: 'keep' | 'revoke', event?: MouseEvent) {
  // A rapid second click belongs to the previous review, even if its save has finished.
  if (decisionCooldown.value || (event && event.detail > 1)) return;
  const item = selected.value;
  if (busy.value || !item?.can_decide || item.decision || item.campaign_status !== 'active') return;
  const index = selectedIndex.value;
  void run(async () => {
    notice.value = '';
    await props.request(
      `certification-campaigns/${item.campaign_id}/items/${item.id}/decision`,
      { decision, comment: comment.value, version: item.version },
      'POST',
    );
    decisionCooldown.value = true;
    cooldownTimer = setTimeout(() => {
      decisionCooldown.value = false;
    }, 500);
    notice.value = `${decision === 'keep' ? 'Kept' : 'Revoked'} ${item.snapshot.targetName} for ${item.snapshot.identityName}.`;
    delete drafts[item.id];
    confirmRevoke.value = false;
    selectedId.value = '';
    items.value = items.value.filter((row) => row.id !== item.id);
    // The next undecided item moves into this position after removal, including across page boundaries.
    try {
      await load(offset.value, index);
      await focusReview();
    } catch {
      throw new Error(
        'Your decision was saved, but the next review could not be loaded. Refresh to continue.',
      );
    }
  });
}
onMounted(() => void run(() => load()));
</script>

<template>
  <section class="container-fluid px-3 px-lg-4 py-4">
    <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-2">
      <WorkspaceHeading>Access reviews</WorkspaceHeading>
    </div>
    <p class="text-body-secondary">
      Decide whether each person still needs their current access. Each saved decision opens the
      next review.
    </p>
    <WorkQueueTabs
      label="Review status"
      :active="status"
      :busy="busy"
      :items="[
        { key: 'pending', label: 'To review' + (loaded ? ' (' + pending + ')' : '') },
        { key: 'reviewed', label: 'Reviewed' },
      ]"
      @change="filter($event as 'pending' | 'reviewed')"
    />
    <div class="work-queue-toolbar mb-3">
      <form class="d-flex flex-grow-1 gap-2" role="search" @submit.prevent="filter()">
        <label class="visually-hidden" for="review-search"
          >Search people, access, applications or campaigns</label
        >
        <input
          id="review-search"
          v-model="search"
          class="form-control"
          type="search"
          maxlength="200"
          :disabled="busy"
          placeholder="Search people, access, applications or campaigns"
        />
        <AppButton :disabled="busy" type="submit" label="Search" />
        <AppButton
          v-if="appliedSearch"
          :disabled="busy"
          @click="filter(status, true)"
          label="Clear"
        />
      </form>
      <AppButton :disabled="busy" @click="refresh" class="btn-sm" type="submit" label="Refresh" />
    </div>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="small text-success mb-3" role="status">{{ notice }}</p>
    <p v-if="busy && !loaded" role="status">Loading reviews…</p>
    <WorkQueueLayout
      v-if="items.length"
      v-model:show-list="showList"
      :busy="busy"
      list-label="Review queue"
      browse-label="Browse reviews"
      return-label="Return to review"
    >
      <template #list>
        <div class="card overflow-hidden">
          <div class="px-3 py-2 border-bottom small text-body-secondary">
            {{ total }}
            {{
              status === 'pending'
                ? 'to review · earliest deadline first'
                : 'reviewed · most recent first'
            }}<span v-if="appliedSearch"> matching “{{ appliedSearch }}”</span>
          </div>
          <div class="list-group list-group-flush review-queue-list">
            <button
              v-for="item in items"
              :key="item.id"
              class="list-group-item list-group-item-action text-break p-3"
              :aria-current="selectedId === item.id ? 'true' : undefined"
              :disabled="busy"
              @click="select(item)"
            >
              <strong class="d-block">{{ item.snapshot.identityName }}</strong>
              <span class="d-block">{{ item.snapshot.targetName }}</span>
              <small class="d-block text-body-secondary">{{ applicationSummary(item) }}</small>
              <span class="d-flex flex-wrap gap-2 align-items-center mt-2">
                <span v-if="privileged(item)" class="badge text-bg-warning">Privileged</span>
                <StatusBadge v-if="item.decision" :status="item.decision" />
                <small v-else :class="{ 'fw-bold': overdue(item) }"
                  >{{ overdue(item) ? 'Overdue · ' : '' }}Due {{ date(item.due_at) }}</small
                >
              </span>
            </button>
          </div>
          <DirectoryPager
            :total="total"
            :offset="offset"
            :limit="limit"
            :count="items.length"
            :disabled="busy"
            label="Review queue pages"
            @page="page"
          />
        </div>
      </template>

      <article
        v-if="selected"
        :key="selected.id"
        class="card p-3 p-md-4 text-break"
        aria-label="Current access review"
      >
        <div
          class="work-item-navigation d-flex flex-wrap align-items-center justify-content-between gap-2"
        >
          <span class="small text-body-secondary"
            >Review {{ offset + selectedIndex + 1 }} of {{ total }}</span
          >
          <div class="d-flex gap-2">
            <AppButton
              :disabled="busy || offset + selectedIndex === 0"
              @click="move(-1)"
              class="btn-sm"
              type="submit"
              label="Previous review"
            />
            <AppButton
              :disabled="busy || total < 2"
              @click="move(1)"
              class="btn-sm"
              type="submit"
              :label="offset + selectedIndex + 1 >= total ? 'Back to first review' : 'Next review'"
            />
          </div>
        </div>
        <p class="small text-body-secondary mb-1">
          {{ selected.campaign_name }} · Due {{ date(selected.due_at)
          }}<strong v-if="overdue(selected)" class="text-danger"> · Overdue</strong>
        </p>
        <h2 ref="heading" tabindex="-1" class="fs-4 fw-semibold review-heading">
          {{
            selected.decision
              ? `Access review for ${selected.snapshot.identityName}`
              : `Should ${selected.snapshot.identityName} keep this access?`
          }}
        </h2>
        <div class="bg-body-tertiary rounded p-3 my-3">
          <div class="small text-body-secondary">
            {{ selected.target_type === 'role' ? 'Role membership' : 'Direct entitlement' }}
          </div>
          <div class="fs-5 fw-semibold">{{ selected.snapshot.targetName }}</div>
          <div class="mt-1">
            {{
              applications(selected).join(', ') || 'No application entitlements in this assignment'
            }}
          </div>
          <span v-if="privileged(selected)" class="badge text-bg-warning mt-2"
            >Privileged access</span
          >
          <div v-if="selected.snapshot.validUntil" class="small mt-2">
            Expires {{ date(selected.snapshot.validUntil) }}
          </div>
        </div>
        <div class="d-flex align-items-center gap-1 small mb-2">
          <span
            >Assigned to
            <strong>{{
              selected.reviewer_workgroup_name || selected.reviewer_name || 'You'
            }}</strong></span
          >
          <button
            v-if="
              !selected.decision &&
              selected.can_decide &&
              selected.campaign_status === 'active' &&
              !showReassign
            "
            type="button"
            class="btn btn-sm btn-link text-body-secondary"
            title="Reassign reviewer"
            :aria-label="
              'Reassign review assigned to ' +
              (selected.reviewer_workgroup_name || selected.reviewer_name || 'you')
            "
            :disabled="busy"
            @click="
              showReassign = true;
              confirmRevoke = false;
            "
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
          </button>
        </div>
        <p v-if="selected.reviewer_workgroup_id" class="small text-body-secondary">
          Any eligible current member can decide; the first decision completes this review.
        </p>
        <ReviewerReassignment
          v-if="showReassign"
          :key="selected.id"
          :request="request"
          :campaign-id="selected.campaign_id"
          :item="selected"
          :busy="busy"
          @submit="reassign"
          @cancel="showReassign = false"
        />
        <p v-if="selected.snapshot.reason" class="mb-2">
          <span class="text-body-secondary">Assignment reason: </span>{{ selected.snapshot.reason }}
        </p>
        <p v-if="selected.target_type === 'role'" class="small text-body-secondary">
          Your decision covers the whole role and all
          {{ selected.snapshot.entitlements.length }} included entitlements{{
            applications(selected).length > 1 ? ' across multiple applications' : ''
          }}.
        </p>
        <template
          v-if="
            !showReassign &&
            !selected.decision &&
            selected.can_decide &&
            selected.campaign_status === 'active'
          "
        >
          <details class="my-3">
            <summary>
              Add a decision comment (optional)<span
                v-if="comment"
                class="small text-body-secondary"
              >
                · Draft saved while you browse</span
              >
            </summary>
            <FormField
              label="Decision comment"
              label-class="form-label d-block mt-2"
              as="textarea"
              v-model="comment"
              :disabled="busy"
              maxlength="2000"
              rows="2"
            />
          </details>
          <div class="d-flex flex-wrap gap-2 align-items-center my-3" aria-label="Review decision">
            <AppButton
              :disabled="busy || confirmRevoke || decisionCooldown"
              @click="decide('keep', $event)"
              type="submit"
              variant="primary"
              label="Keep access"
            />
            <AppButton
              :disabled="busy || confirmRevoke || decisionCooldown"
              @click="confirmRevoke = true"
              type="submit"
              variant="outline-danger"
              label="Revoke access"
            />
            <span class="small text-body-secondary">Saves and opens the next review</span>
          </div>
          <div
            v-if="confirmRevoke"
            class="alert alert-danger"
            role="group"
            aria-label="Confirm revocation"
          >
            <p>
              Revoke <strong>{{ selected.snapshot.targetName }}</strong> for
              <strong>{{ selected.snapshot.identityName }}</strong
              >?
            </p>
            <p class="small">
              This removes the entire assignment. Other valid grants remain. Application changes
              begin after this final decision and are verified separately.
            </p>
            <div class="d-flex flex-wrap gap-2">
              <AppButton
                :disabled="busy"
                @click="decide('revoke', $event)"
                type="submit"
                variant="danger"
                label="Confirm revocation"
              />
              <AppButton
                :disabled="busy"
                @click="confirmRevoke = false"
                type="submit"
                label="Cancel"
              />
            </div>
          </div>
        </template>
        <div v-else-if="selected.decision" class="border rounded p-3 my-3">
          <StatusBadge :status="selected.decision" />
          <span class="ms-2"
            >Decided {{ selected.decided_at ? date(selected.decided_at) : 'previously' }}</span
          >
          <p v-if="selected.decision_reviewer_name" class="small mb-0 mt-2">
            Decided by {{ selected.decision_reviewer_name
            }}<span v-if="selected.decision_workgroup_name">
              for {{ selected.decision_workgroup_name }}</span
            >.
          </p>
          <p v-if="selected.comment" class="mb-0 mt-2">{{ selected.comment }}</p>
        </div>
        <p v-else-if="!showReassign" class="alert alert-warning">
          This review cannot be decided by you. Ask an administrator to check the reviewer
          assignment.
        </p>
        <p v-if="selected.resolution_reason" class="small text-body-secondary">
          {{ selected.resolution_reason }}
        </p>
        <h3 class="fs-6 mt-3">Included access</h3>
        <p v-if="!selected.snapshot.entitlements.length" class="small text-body-secondary">
          No entitlements were captured for this assignment.
        </p>
        <ul v-else class="mb-2">
          <li v-for="entry in selected.snapshot.entitlements.slice(0, 5)" :key="entry.id">
            {{ entry.application_name }} · {{ entry.name }}
            <strong v-if="entry.privileged">· Privileged</strong>
          </li>
        </ul>
        <details v-if="selected.snapshot.entitlements.length > 5" class="my-3">
          <summary>{{ selected.snapshot.entitlements.length - 5 }} more entitlements</summary>
          <ul class="mt-2">
            <li v-for="entry in selected.snapshot.entitlements.slice(5)" :key="entry.id">
              {{ entry.application_name }} · {{ entry.name }}
              <strong v-if="entry.privileged">· Privileged</strong>
            </li>
          </ul>
        </details>
        <ReviewEvidence :item="selected" />
      </article>
      <p v-else class="card p-4" role="status">
        {{ busy ? 'Loading the next review…' : 'Refresh to continue reviewing.' }}
      </p>
    </WorkQueueLayout>
    <div v-else-if="loaded && !error && !busy" class="card p-4 p-md-5 text-center" role="status">
      <h2 class="fs-4">
        {{
          appliedSearch
            ? 'No matching reviews'
            : status === 'pending'
              ? 'You’re all caught up'
              : 'No completed reviews yet'
        }}
      </h2>
      <p class="text-body-secondary mb-0">
        {{
          appliedSearch
            ? 'Try a different person, access item, application or campaign.'
            : status === 'pending'
              ? 'No open access reviews are assigned to you. Completed decisions are available under Reviewed.'
              : 'Your completed decisions will appear here.'
        }}
      </p>
    </div>
    <p v-else-if="busy && loaded" role="status">Loading reviews…</p>
  </section>
</template>

<style scoped>
.review-heading:focus {
  outline: none;
}
</style>
