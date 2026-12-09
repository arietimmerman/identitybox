<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { ref, watch } from 'vue';
const props = defineProps<{
  request: ApiRequest;
}>();
const resource = ref('applications'),
  search = ref(''),
  offset = ref(0),
  total = ref(0),
  error = ref(''),
  busy = ref(false);
const items = ref<Record<string, string>[]>([]);
let generation = 0;
async function load() {
  const current = ++generation;
  busy.value = true;
  error.value = '';
  try {
    const result = await props.request<{ items: Record<string, string>[]; total: number }>(
      `internal-access/objects/${resource.value}?search=${encodeURIComponent(search.value)}&offset=${offset.value}`,
    );
    if (current === generation) {
      items.value = result.items;
      total.value = result.total;
    }
  } catch (e) {
    if (current === generation) {
      items.value = [];
      total.value = 0;
      error.value = String(e);
    }
  } finally {
    if (current === generation) busy.value = false;
  }
}
watch(resource, () => {
  offset.value = 0;
  items.value = [];
  void load();
});
void load();
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4">
    <WorkspaceHeading>Shared directory</WorkspaceHeading>
    <p>
      Browse workspace records you have permission to view. To request application access, use
      Request access.
    </p>
    <nav class="nav nav-tabs my-3" aria-label="Object type">
      <button
        v-for="type in ['applications', 'identities', 'accounts', 'roles', 'workgroups']"
        :key="type"
        class="nav-link text-capitalize"
        :class="{ active: resource === type }"
        :aria-pressed="resource === type"
        @click="resource = type"
      >
        {{ type }}
      </button>
    </nav>
    <form
      class="d-flex flex-wrap align-items-end gap-3 my-3"
      @submit.prevent="
        offset = 0;
        load();
      "
    >
      <FormField
        label="Search by name"
        label-class="form-label flex-grow-1 mb-0"
        v-model="search"
        maxlength="200"
      /><AppButton :disabled="busy" type="submit" variant="primary" label="Search" />
    </form>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="busy" role="status">Loading…</p>
    <template v-else
      ><p>{{ total }} accessible objects</p>
      <table class="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Details</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id">
            <td>{{ item.name }}</td>
            <td>{{ item.email || item.description || '—' }}</td>
            <td>{{ item.status || '—' }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="!items.length">
        No matching objects are available with your current permissions.
      </p></template
    >
    <AppButton
      :disabled="busy || offset === 0"
      @click="
        offset -= 50;
        load();
      "
      type="submit"
      label="Previous"
    /><AppButton
      :disabled="busy || offset + 50 >= total"
      @click="
        offset += 50;
        load();
      "
      type="submit"
      label="Next"
    />
  </section>
</template>
