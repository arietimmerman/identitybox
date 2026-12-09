<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { onMounted, ref } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
const props = defineProps<{ request: ApiRequest }>();
const state = ref<{
  lastSuccessAt: string | null;
  nextAttemptAt: string | null;
  lastError: string | null;
}>();
const busy = ref(false),
  error = ref(''),
  notice = ref('');
async function load() {
  try {
    state.value = await props.request('administration-dashboard/collection');
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to load metric collection';
  }
}
async function refresh() {
  error.value = '';
  busy.value = true;
  try {
    await load();
  } finally {
    busy.value = false;
  }
}
async function collect() {
  error.value = '';
  notice.value = '';
  busy.value = true;
  try {
    const result = await props.request<{ queued: boolean }>(
      'administration-dashboard/collection',
      {},
      'POST',
    );
    notice.value = result.queued
      ? 'Collection queued. The background worker will update the dashboard when complete.'
      : 'Metric collection is already running.';
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to queue collection';
  } finally {
    busy.value = false;
  }
}
onMounted(refresh);
</script>
<template>
  <section class="card p-3 my-4">
    <div class="d-flex flex-wrap justify-content-between gap-3">
      <div>
        <h2 class="fs-5">Governance metric collection</h2>
        <p class="small text-body-secondary">
          Hourly background snapshots of account correlation, assignment coverage and desired-access
          fulfillment for the administration dashboard.
        </p>
      </div>
      <a href="#dashboard">View dashboard</a>
    </div>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <p v-if="state?.lastError" class="alert alert-warning" role="status">{{ state.lastError }}</p>
    <p v-if="state" class="small text-body-secondary">
      Last collected:
      {{
        state.lastSuccessAt ? new Date(state.lastSuccessAt).toLocaleString() : 'Not yet collected'
      }}
      · Next eligible run:
      {{ state.nextAttemptAt ? new Date(state.nextAttemptAt).toLocaleString() : 'Awaiting worker' }}
    </p>
    <div class="d-flex gap-2">
      <AppButton
        :disabled="busy"
        @click="collect"
        type="submit"
        variant="outline-primary"
        label="Collect metrics now"
      /><AppButton
        :disabled="busy"
        @click="refresh"
        type="submit"
        label="Refresh collection status"
      />
    </div>
  </section>
</template>
