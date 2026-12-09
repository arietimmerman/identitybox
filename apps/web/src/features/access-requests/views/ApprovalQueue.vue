<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import WorkQueueLayout from '../../../shared/components/WorkQueueLayout.vue';
import { computed, nextTick, onMounted, onScopeDispose, reactive, ref } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import { useMutation } from '../../../shared/composables/use-mutation';
import RequestItemSummary from '../components/RequestItemSummary.vue';
import ApprovalRoleDetails from '../components/ApprovalRoleDetails.vue';
import type { RequestRecord } from '../request';

const props = defineProps<{ request: ApiRequest }>();
const emit = defineEmits<{ 'pending-count': [count: number] }>();
const rows = ref<RequestRecord[]>([]),
  selectedId = ref('');
const selected = computed(() => rows.value.find((row) => row.id === selectedId.value));
const item = computed(() => selected.value?.items[0]);
const approval = computed(
  () => item.value?.approvals.find((a) => a.id === selected.value?.id) ?? item.value?.approvals[0],
);
const index = computed(() => rows.value.findIndex((row) => row.id === selectedId.value));
const total = ref(0),
  pending = ref(0),
  offset = ref(0),
  loaded = ref(false);
const search = ref(''),
  appliedSearch = ref(''),
  showList = ref(false),
  reject = ref(false);
const error = ref(''),
  notice = ref(''),
  heading = ref<HTMLElement>();
const drafts = reactive<Record<string, string>>({});
const { busy, run } = useMutation('Unable to load approvals. Refresh to retry.', error);
let cooldown = false,
  timer: ReturnType<typeof setTimeout> | undefined;
onScopeDispose(() => clearTimeout(timer));
async function focus() {
  await nextTick();
  heading.value?.focus({ preventScroll: true });
}
function select(record: RequestRecord) {
  if (busy.value) return;
  selectedId.value = record.id;
  reject.value = false;
  showList.value = false;
  void focus();
}
async function load(
  page = offset.value,
  nextIndex = index.value,
  preserve = selectedId.value,
): Promise<void> {
  const params = new URLSearchParams({ search: appliedSearch.value, offset: String(page) });
  const data = await props.request<{ items: RequestRecord[]; total: number; pending: number }>(
    `access-requests/approval-queue?${params}`,
  );
  if (page > 0 && !data.items.length) return load(0, 0, '');
  rows.value = data.items;
  total.value = data.total;
  pending.value = data.pending;
  emit('pending-count', data.pending);
  offset.value = page;
  selectedId.value =
    data.items.find((r) => r.id === preserve)?.id ??
    data.items[nextIndex]?.id ??
    data.items[0]?.id ??
    '';
  loaded.value = true;
  reject.value = false;
}
function filter(clear = false) {
  if (busy.value) return;
  if (clear) search.value = '';
  appliedSearch.value = search.value.trim();
  void run(() => load(0, 0, ''));
}
function page(value: number, nextIndex = 0) {
  void run(async () => {
    await load(value, nextIndex, '');
    await focus();
  });
}
function move(direction: number) {
  if (busy.value) return;
  const next = index.value + direction;
  if (rows.value[next]) select(rows.value[next]);
  else if (direction > 0 && offset.value + rows.value.length < total.value) page(offset.value + 25);
  else if (direction < 0 && offset.value > 0) page(offset.value - 25, 24);
}
function decide(value: 'approve' | 'reject', event?: MouseEvent) {
  const record = selected.value,
    current = approval.value;
  if (
    busy.value ||
    cooldown ||
    (event && event.detail > 1) ||
    !record ||
    !current ||
    current.status !== 'pending' ||
    record.canDecide === false ||
    item.value?.status !== 'pending'
  )
    return;
  const nextIndex = index.value;
  void run(async () => {
    notice.value = '';
    await props.request(
      `access-requests/approvals/${current.id}/decision`,
      { decision: value, comment: drafts[current.id] || '' },
      'POST',
    );
    cooldown = true;
    timer = setTimeout(() => {
      cooldown = false;
    }, 500);
    notice.value = value === 'approve' ? 'Approval recorded.' : 'Rejection recorded.';
    delete drafts[current.id];
    rows.value = rows.value.filter((row) => row.id !== record.id);
    selectedId.value = '';
    reject.value = false;
    try {
      await load(offset.value, nextIndex, '');
      await focus();
    } catch {
      throw new Error(
        'Your decision was saved, but the next approval could not be loaded. Refresh to continue.',
      );
    }
  });
}
onMounted(() => void run(() => load(0, 0, '')));
</script>
<template>
  <section aria-label="Approval workspace" :aria-busy="busy">
    <div class="work-queue-toolbar mb-3">
      <form class="d-flex flex-grow-1 gap-2" role="search" @submit.prevent="filter()">
        <input
          v-model="search"
          class="form-control"
          type="search"
          maxlength="200"
          :disabled="busy"
          aria-label="Search recipients, requesters or access"
          placeholder="Search recipients, requesters or access"
        />
        <AppButton :disabled="busy" type="submit" label="Search" />
        <AppButton v-if="appliedSearch" :disabled="busy" @click="filter(true)" label="Clear" />
      </form>
      <AppButton
        :disabled="busy"
        @click="run(() => load())"
        class="btn-sm"
        type="submit"
        label="Refresh"
      />
    </div>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="small text-success" role="status">{{ notice }}</p>
    <p v-if="busy && !loaded" role="status">Loading approvals…</p>
    <p v-if="loaded && !rows.length && !error" class="card p-4 text-center text-body-secondary">
      {{ appliedSearch ? 'No pending approvals match this search.' : 'No pending approvals.' }}
    </p>
    <WorkQueueLayout
      v-if="rows.length"
      v-model:show-list="showList"
      :busy="busy"
      list-label="Approval queue"
      browse-label="Browse approvals"
      return-label="Return to approval"
    >
      <template #list>
        <div class="card overflow-hidden">
          <div class="px-3 py-2 border-bottom small text-body-secondary">
            {{ total }} pending<span v-if="appliedSearch"> of {{ pending }}</span> · oldest first
          </div>
          <div class="list-group list-group-flush approval-list">
            <button
              v-for="record in rows"
              :key="record.id"
              type="button"
              class="list-group-item list-group-item-action text-start p-3"
              :aria-current="selectedId === record.id ? 'true' : undefined"
              :disabled="busy"
              @click="select(record)"
            >
              <span class="d-flex justify-content-between align-items-start gap-2">
                <strong>{{ record.items[0]?.identityName }}</strong>
                <span
                  class="badge"
                  :class="
                    record.items[0]?.action === 'remove' ? 'text-bg-warning' : 'text-bg-light'
                  "
                  >{{ record.items[0]?.action === 'remove' ? 'Remove' : 'Grant' }}</span
                >
              </span>
              <span class="d-block mt-1">{{ record.items[0]?.targetName }}</span>
              <small class="d-block text-body-secondary mt-1"
                >Requested by {{ record.requesterName }} ·
                {{ new Date(record.createdAt).toLocaleDateString() }}</small
              >
            </button>
          </div>
          <DirectoryPager
            :total="total"
            :offset="offset"
            :count="rows.length"
            :limit="25"
            :disabled="busy"
            label="Approval queue pages"
            @page="page($event)"
          />
        </div>
      </template>
      <section v-if="selected && item && approval" aria-label="Current approval">
        <div class="card p-3 p-md-4">
          <div
            class="work-item-navigation d-flex flex-wrap justify-content-between align-items-center gap-2"
          >
            <span class="small text-body-secondary"
              >{{ offset + index + 1 }} of {{ total }} · Step {{ approval.stepIndex + 1 }}</span
            >
            <div class="d-flex gap-2">
              <AppButton
                :disabled="busy || offset + index === 0"
                @click="move(-1)"
                class="btn-sm"
                type="submit"
                label="Previous approval"
              />
              <AppButton
                :disabled="busy || offset + index + 1 >= total"
                @click="move(1)"
                class="btn-sm"
                type="submit"
                label="Next approval"
              />
            </div>
          </div>
          <h2 ref="heading" tabindex="-1" class="fs-4 fw-semibold">
            Approve {{ item.action === 'remove' ? 'removing' : 'granting' }} this access?
          </h2>
          <RequestItemSummary :item="item" :requester="selected">
            <template #access-details
              ><ApprovalRoleDetails
                v-if="item.targetType === 'role'"
                :key="approval.id"
                :request="request"
                :approval-id="approval.id"
            /></template>
          </RequestItemSummary>
          <div v-if="selected.comment" class="border-start border-3 ps-3 my-3">
            <div class="small text-body-secondary">Request comment</div>
            <p class="mb-0 text-break">{{ selected.comment }}</p>
          </div>
          <p class="small text-body-secondary">
            Your decision applies to this workflow step. Further approvals may be needed before the
            {{ item.action === 'remove' ? 'removal' : 'grant' }} is fulfilled.
          </p>
          <template
            v-if="
              selected.canDecide !== false &&
              approval.status === 'pending' &&
              item.status === 'pending'
            "
          >
            <details :key="approval.id" class="mb-3">
              <summary>Add a decision comment (optional)</summary>
              <textarea
                v-model="drafts[approval.id]"
                class="form-control mt-2"
                :disabled="busy"
                maxlength="2000"
                rows="2"
                :aria-label="`Decision comment for ${item.identityName}, ${item.targetName || item.targetType}`"
              />
            </details>
            <div v-if="!reject" class="d-flex flex-wrap gap-2">
              <button class="btn btn-primary" :disabled="busy" @click="decide('approve', $event)">
                Approve {{ item.action === 'remove' ? 'removal' : 'access' }} &amp; next
              </button>
              <AppButton
                :disabled="busy"
                @click="reject = true"
                type="submit"
                variant="outline-danger"
                label="Reject…"
              />
            </div>
            <div v-else class="border border-danger-subtle rounded p-3">
              <strong
                >Reject this {{ item.action === 'remove' ? 'removal' : 'access' }} request?</strong
              >
              <p class="small mt-2">
                This ends approval of this requested access item for {{ item.identityName }}.
              </p>
              <AppButton
                :disabled="busy"
                @click="decide('reject', $event)"
                class="me-2"
                type="submit"
                variant="danger"
                label="Reject & next"
              />
              <AppButton :disabled="busy" @click="reject = false" type="submit" label="Cancel" />
            </div>
          </template>
          <p v-else class="alert alert-secondary">
            This approval is read-only. Refresh to see your current work.
          </p>
          <details class="border-top pt-3 mt-4 small text-body-secondary">
            <summary>Request details</summary>
            <p class="mt-2 mb-1">Submitted {{ new Date(selected.createdAt).toLocaleString() }}</p>
            <p class="text-break mb-1">Request ID: {{ selected.requestId || selected.id }}</p>
            <a :href="`#access-approvals?id=${encodeURIComponent(approval.id)}`"
              >View approval item</a
            >
          </details>
        </div>
      </section>
    </WorkQueueLayout>
  </section>
</template>
<style scoped></style>
