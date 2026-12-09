<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import type { RequestRecord } from '../request';
import RequestFormTask from './RequestFormTask.vue';
import RequestItemSummary from './RequestItemSummary.vue';
const props = defineProps<{ request: ApiRequest }>();
const emit = defineEmits<{ submitted: [] }>();
const records = ref<RequestRecord[]>([]),
  offset = ref(0),
  hasMore = ref(false),
  busy = ref(false),
  error = ref('');
async function load(next = offset.value) {
  busy.value = true;
  error.value = '';
  try {
    const page = await props.request<{ items: RequestRecord[]; hasMore: boolean }>(
      `access-requests/form-tasks?offset=${next}`,
    );
    records.value = page.items;
    hasMore.value = page.hasMore;
    offset.value = next;
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to load forms';
  } finally {
    busy.value = false;
  }
}
async function submitted() {
  await load(0);
  emit('submitted');
}
onMounted(() => load(0));
</script>
<template>
  <section v-if="records.length || error || busy || offset" class="card p-3 mb-3">
    <h2 class="fs-5">Information needed from you</h2>
    <p class="text-body-secondary">Complete these forms to move your requests forward.</p>
    <p v-if="busy" role="status">Loading forms…</p>
    <div v-if="error" class="alert alert-danger" role="alert">
      {{ error }}
      <button type="button" class="btn btn-sm btn-outline-danger" @click="load()">Retry</button>
    </div>
    <template v-for="record in records" :key="record.items[0].id"
      ><RequestItemSummary :item="record.items[0]" :requester="record" /><RequestFormTask
        :item="record.items[0]"
        :request="request"
        @submitted="submitted"
    /></template>
    <div v-if="offset || hasMore" class="d-flex gap-2">
      <button
        class="btn btn-outline-secondary"
        :disabled="busy || !offset"
        @click="load(Math.max(0, offset - 20))"
      >
        Previous</button
      ><button
        class="btn btn-outline-secondary"
        :disabled="busy || !hasMore"
        @click="load(offset + 20)"
      >
        Next
      </button>
    </div>
  </section>
</template>
