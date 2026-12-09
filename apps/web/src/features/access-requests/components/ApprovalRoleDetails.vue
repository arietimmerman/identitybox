<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import { onScopeDispose, ref } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import AppDialog from '../../../shared/components/AppDialog.vue';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
const props = defineProps<{ request: ApiRequest; approvalId: string }>();
type Contents = {
  role: {
    name: string;
    description: string | null;
    kind: string;
    status: string;
    ownerName: string | null;
    ownerWorkgroupName: string | null;
  };
  items: {
    id: string;
    type: string;
    name: string;
    description: string | null;
    status: string;
    applicationName: string | null;
    includedVia: string | null;
  }[];
  total: number;
  offset: number;
  limit: number;
};
const open = ref(false),
  busy = ref(false),
  error = ref(''),
  search = ref('');
const result = ref<Contents>();
let generation = 0;
async function load(offset = 0) {
  const current = ++generation;
  busy.value = true;
  error.value = '';
  try {
    const query = new URLSearchParams({ search: search.value, offset: String(offset) });
    const response = await props.request<Contents>(
      `access-requests/approvals/${encodeURIComponent(props.approvalId)}/role?${query}`,
    );
    if (current === generation) result.value = response;
  } catch (e) {
    if (current === generation)
      error.value = e instanceof Error ? e.message : 'Unable to load role details';
  } finally {
    if (current === generation) busy.value = false;
  }
}
function show() {
  open.value = true;
  search.value = '';
  result.value = undefined;
  void load();
}
function close() {
  open.value = false;
  generation++;
  busy.value = false;
}
onScopeDispose(() => generation++);
</script>
<template>
  <AppButton @click="show" class="btn-sm p-0 mt-2" variant="link" label="View role details" />
  <AppDialog :open="open" title="Requested role details" size="large" @close="close">
    <div v-if="error" class="alert alert-danger" role="alert">
      {{ error }} <AppButton @click="load()" type="submit" variant="link" label="Retry" />
    </div>
    <p v-if="busy" role="status">Loading role details…</p>
    <template v-if="result">
      <h3 class="fs-4 text-break">{{ result.role.name }}</h3>
      <p class="small text-body-secondary">
        {{ result.role.kind === 'technical' ? 'Technical role' : 'Business role' }} ·
        <StatusBadge :status="result.role.status" />
      </p>
      <p class="text-break" style="white-space: pre-wrap">
        {{ result.role.description || 'No description provided.' }}
      </p>
      <p v-if="result.role.ownerName || result.role.ownerWorkgroupName" class="small">
        <strong>Owners:</strong>
        {{ [result.role.ownerName, result.role.ownerWorkgroupName].filter(Boolean).join(' · ') }}
      </p>
      <h4 class="fs-6 mt-4">Included roles and entitlements</h4>
      <p class="small text-body-secondary">
        Current role contents, including nested roles. These may have changed since submission. This
        is not evidence of provisioned access. Removing a role may leave access granted through
        other assignments.
      </p>
      <form class="d-flex gap-2 mb-3" @submit.prevent="load()">
        <FormField
          label="Search role contents"
          label-class="flex-grow-1 small"
          v-model="search"
          maxlength="200"
          placeholder="Role, entitlement or application"
        />
        <AppButton :disabled="busy" class="align-self-end" type="submit" label="Search" />
      </form>
      <div :aria-busy="busy" class="table-responsive">
        <table class="table align-middle">
          <thead>
            <tr>
              <th scope="col">Included access</th>
              <th scope="col">Application</th>
              <th scope="col">Included through</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in result.items" :key="item.id">
              <td class="text-break">
                <strong>{{ item.name }}</strong
                ><small class="d-block text-body-secondary"
                  >{{ item.type === 'role' ? 'Included role' : 'Entitlement' }} ·
                  {{ item.status }}</small
                >
                <p v-if="item.description" class="small mb-0">{{ item.description }}</p>
              </td>
              <td class="text-break">{{ item.applicationName || '—' }}</td>
              <td class="text-break">{{ item.includedVia || 'Role hierarchy' }}</td>
            </tr>
            <tr v-if="!result.items.length">
              <td colspan="3" class="text-body-secondary text-center py-4">
                {{ search ? 'No matching role contents.' : 'No included roles or entitlements.' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <DirectoryPager
        :total="result.total"
        :offset="result.offset"
        :limit="result.limit"
        :count="result.items.length"
        :disabled="busy"
        label="Role contents pages"
        @page="load"
      />
    </template>
    <template #footer
      ><AppButton @click="close" type="submit" variant="secondary" label="Back to approval"
    /></template>
  </AppDialog>
</template>
