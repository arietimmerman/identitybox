<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { ref } from 'vue';
const props = defineProps<{
  request: ApiRequest;
}>();
const expanded = ref(false);
function toggle(event: Event) {
  expanded.value = (event.target as HTMLDetailsElement).open;
  if (expanded.value) void load();
}
const items = ref<
    {
      id: string;
      identityId: string;
      identityName: string;
      previousOwner: string;
      escalated: boolean;
    }[]
  >([]),
  total = ref(0),
  offset = ref(0),
  search = ref(''),
  error = ref(''),
  busy = ref(false);
async function load(page = 0) {
  busy.value = true;
  error.value = '';
  try {
    const result = await props.request<{ items: typeof items.value; total: number }>(
      `identities/ownership-tasks?${new URLSearchParams({ search: search.value, offset: String(page), limit: '25' })}`,
    );
    items.value = result.items;
    total.value = result.total;
    offset.value = page;
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to load ownership tasks';
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <details class="card p-3 mb-3" @toggle="toggle">
    <summary>Ownership reassignment</summary>
    <template v-if="expanded">
      <p class="form-text">
        When an accountable owner becomes inactive, their identities remain active and a
        reassignment task is opened. Saving a new active owner resolves the task. Tasks older than
        seven days need escalation.
      </p>
      <form class="d-flex gap-2 my-3" @submit.prevent="load()">
        <input
          class="form-control"
          v-model="search"
          placeholder="Search identities"
          aria-label="Search ownership tasks"
        /><AppButton :disabled="busy" type="submit" variant="outline-primary" label="Search" />
      </form>
      <p v-if="error" class="alert alert-danger">{{ error }}</p>
      <p v-else-if="!busy && !items.length">No pending ownership tasks.</p>
      <ul class="list-group">
        <li
          v-for="task in items"
          :key="task.id"
          class="list-group-item d-flex flex-wrap gap-2 justify-content-between"
        >
          <div>
            <a :href="`#identities/${task.identityId}`">{{ task.identityName }}</a
            ><small class="d-block text-body-secondary"
              >Previous owner: {{ task.previousOwner }}</small
            >
          </div>
          <span v-if="task.escalated" class="badge text-bg-warning align-self-center"
            >Escalation needed</span
          >
        </li>
      </ul>
      <div v-if="total" class="d-flex align-items-center gap-3 mt-3">
        <AppButton
          :disabled="busy || offset === 0"
          @click="load(offset - 25)"
          label="Previous"
        /><span>{{ offset + 1 }}–{{ Math.min(offset + 25, total) }} of {{ total }}</span
        ><AppButton
          :disabled="busy || offset + 25 >= total"
          @click="load(offset + 25)"
          label="Next"
        />
      </div>
    </template>
  </details>
</template>
