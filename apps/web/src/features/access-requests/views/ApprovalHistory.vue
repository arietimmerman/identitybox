<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import WorkQueueLayout from '../../../shared/components/WorkQueueLayout.vue';
import { computed, nextTick, ref, watch } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import RequestItemSummary from '../components/RequestItemSummary.vue';
import ApprovalRoleDetails from '../components/ApprovalRoleDetails.vue';
import type { RequestRecord } from '../request';

const props = defineProps<{
  request: ApiRequest;
  records: RequestRecord[];
  total: number;
  offset: number;
  status: string;
  busy: boolean;
  error: boolean;
}>();
const emit = defineEmits<{
  page: [offset: number];
  filter: [status: string];
  open: [id: string];
  refresh: [];
}>();
const selectedId = ref(''),
  showList = ref(false),
  heading = ref<HTMLElement>();
const selected = computed(() => props.records.find((record) => record.id === selectedId.value));
const item = computed(() => selected.value?.items[0]);
const decision = computed(
  () =>
    item.value?.approvals.find((approval) => approval.id === selected.value?.id) ??
    item.value?.approvals[0],
);
const index = computed(() => props.records.findIndex((record) => record.id === selectedId.value));
const date = (value?: string | null) =>
  value ? new Date(value).toLocaleString() : 'Date unavailable';
let nextIndex = 0;
watch(
  () => props.records,
  (records) => {
    if (records.length && !records.some((record) => record.id === selectedId.value)) {
      selectedId.value = records[Math.min(nextIndex, records.length - 1)].id;
      nextIndex = 0;
    }
  },
  { immediate: true },
);
async function select(record: RequestRecord) {
  if (props.busy) return;
  selectedId.value = record.id;
  showList.value = false;
  await nextTick();
  heading.value?.focus({ preventScroll: true });
}
function page(offset: number, position = 0) {
  if (props.busy) return;
  nextIndex = position;
  selectedId.value = '';
  showList.value = false;
  emit('page', offset);
}
function move(direction: number) {
  const next = index.value + direction;
  if (props.records[next]) void select(props.records[next]);
  else page(props.offset + direction * 25, direction < 0 ? 24 : 0);
}
function filter(event: Event) {
  selectedId.value = '';
  nextIndex = 0;
  emit('filter', (event.target as HTMLSelectElement).value);
}
</script>
<template>
  <section aria-label="My decision history" :aria-busy="busy">
    <h2 class="visually-hidden">My decision history</h2>
    <div class="work-queue-toolbar mb-3">
      <div class="d-flex align-items-end gap-2">
        <label class="form-label mb-0 small"
          >Your decision
          <select class="form-select" :value="status" :disabled="busy" @change="filter">
            <option value="">All decisions</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
        <AppButton :disabled="busy" @click="emit('refresh')" type="submit" label="Refresh" />
      </div>
    </div>
    <p v-if="busy && !records.length" role="status">Loading decision history…</p>
    <p v-if="!busy && !records.length && !error" class="card p-4 text-center text-body-secondary">
      No decisions match this filter.
    </p>
    <WorkQueueLayout
      v-if="records.length"
      v-model:show-list="showList"
      :busy="busy"
      list-label="Decision history list"
      browse-label="Browse decisions"
      return-label="Return to decision"
    >
      <template #list>
        <div class="card overflow-hidden">
          <div class="px-3 py-2 border-bottom small text-body-secondary">
            {{ total }} decisions · most recent first
          </div>
          <div class="list-group list-group-flush history-list">
            <button
              v-for="record in records"
              :key="record.id"
              type="button"
              class="list-group-item list-group-item-action text-start p-3"
              :aria-current="selectedId === record.id ? 'true' : undefined"
              :disabled="busy"
              @click="select(record)"
            >
              <span class="d-flex justify-content-between align-items-start gap-2">
                <strong>{{ record.items[0]?.identityName }}</strong>
                <StatusBadge :status="record.items[0]?.approvals[0]?.status || 'unknown'" />
              </span>
              <span class="d-block mt-1">{{ record.items[0]?.targetName }}</span>
              <small class="d-block text-body-secondary mt-1"
                >{{ record.items[0]?.action === 'remove' ? 'Removal request' : 'Access request' }} ·
                {{ date(record.items[0]?.approvals[0]?.decidedAt) }}</small
              >
              <small class="d-block text-body-secondary"
                >Requested by {{ record.requesterName }}</small
              >
            </button>
          </div>
          <DirectoryPager
            :total="total"
            :offset="offset"
            :count="records.length"
            :limit="25"
            :disabled="busy"
            label="Decision history pages"
            @page="page($event)"
          />
        </div>
      </template>
      <section v-if="selected && item && decision" aria-label="Selected decision">
        <div class="card p-3 p-md-4">
          <div
            class="work-item-navigation d-flex flex-wrap justify-content-between align-items-center gap-2"
          >
            <span class="small text-body-secondary">{{ offset + index + 1 }} of {{ total }}</span>
            <div class="d-flex gap-2">
              <AppButton
                :disabled="busy || offset + index === 0"
                @click="move(-1)"
                class="btn-sm"
                type="submit"
                label="Previous decision"
              />
              <AppButton
                :disabled="busy || offset + index + 1 >= total"
                @click="move(1)"
                class="btn-sm"
                type="submit"
                label="Next decision"
              />
            </div>
          </div>
          <h2 ref="heading" tabindex="-1" class="fs-4 fw-semibold">
            Your decision for {{ item.identityName }}
          </h2>
          <div class="border rounded p-3 my-3">
            <div class="d-flex flex-wrap align-items-center gap-2">
              <strong>Your decision</strong><StatusBadge :status="decision.status" />
            </div>
            <p class="small text-body-secondary mt-2 mb-0">
              Decided {{ date(decision.decidedAt) }} · Step {{ decision.stepIndex + 1 }}
            </p>
            <p v-if="decision.comment" class="mt-2 mb-0 text-break decision-comment">
              {{ decision.comment }}
            </p>
            <p v-else class="small text-body-secondary mt-2 mb-0">No decision comment recorded.</p>
          </div>
          <RequestItemSummary :item="item" :requester="selected">
            <template #access-details
              ><ApprovalRoleDetails
                v-if="item.targetType === 'role'"
                :key="decision.id"
                :request="request"
                :approval-id="decision.id"
            /></template>
          </RequestItemSummary>
          <div v-if="selected.comment" class="border-start border-3 ps-3 my-3">
            <div class="small text-body-secondary">Request comment</div>
            <p class="mb-0 text-break">{{ selected.comment }}</p>
          </div>
          <p class="small mb-1">
            Overall request outcome <StatusBadge :status="selected.status" />
          </p>
          <p class="small text-body-secondary">
            Your recorded decision applies to this workflow step. Other decisions and application
            fulfillment are tracked separately.
          </p>
          <AppButton
            :disabled="busy"
            @click="emit('open', selected.id)"
            class="btn-sm align-self-start"
            type="submit"
            label="View approval item"
          />
          <details class="border-top pt-3 mt-4 small text-body-secondary">
            <summary>Request details</summary>
            <p class="mt-2 mb-1">Submitted {{ date(selected.createdAt) }}</p>
            <p class="text-break mb-0">Request ID: {{ selected.requestId || selected.id }}</p>
          </details>
        </div>
      </section>
    </WorkQueueLayout>
  </section>
</template>
<style scoped>
.decision-comment {
  white-space: pre-wrap;
}
</style>
