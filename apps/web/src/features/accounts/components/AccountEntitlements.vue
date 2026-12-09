<script setup lang="ts">
import { onMounted, ref } from 'vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import { usePagedQuery } from '../../../shared/composables/use-paged-query';
import type { ApiRequest } from '../../../shared/api/api-client';
const props = defineProps<{ accountId: string; request: ApiRequest }>();
type Entitlement = {
  id: string;
  name: string;
  status: string;
  privileged: boolean;
  source: string;
  observedAt: string | null;
};
const search = ref('');
const { items, total, offset, busy, error, load } = usePagedQuery<Entitlement>({
  limit: 25,
  errorMessage: 'Unable to load account entitlements',
  fetch: (page) => {
    const query = new URLSearchParams({ search: search.value, offset: String(page), limit: '25' });
    return props.request(`accounts/${encodeURIComponent(props.accountId)}/entitlements?${query}`);
  },
});
onMounted(() => void load(0));
</script>
<template>
  <section class="card mt-4" aria-label="Account entitlements">
    <div class="p-3 p-md-4 border-bottom">
      <h2 class="fs-5 mb-2">
        Entitlements <span class="text-body-secondary fs-6">({{ total }})</span>
      </h2>
      <p class="small text-body-secondary mb-3">
        Rights observed on this account in the application. These memberships are independent of
        desired role and entitlement assignments.
      </p>
      <form class="d-flex gap-2 align-items-end" @submit.prevent="load(0)">
        <FormField
          label="Search entitlements"
          v-model="search"
          type="search"
          maxlength="200"
          label-class="flex-grow-1"
        />
        <AppButton label="Search" type="submit" :disabled="busy" />
      </form>
    </div>
    <p v-if="error" class="alert alert-danger m-3" role="alert">
      {{ error }} <AppButton label="Retry" @click="load()" />
    </p>
    <p v-else-if="busy" class="p-3 mb-0" role="status">Loading entitlements…</p>
    <template v-else>
      <p v-if="!items.length" class="p-3 p-md-4 text-body-secondary mb-0">
        {{
          search
            ? 'No entitlements match your search.'
            : 'No entitlement memberships have been observed on this account.'
        }}
      </p>
      <div v-else class="table-responsive">
        <table class="table align-middle mb-0">
          <thead class="table-light">
            <tr>
              <th>Entitlement</th>
              <th>Status</th>
              <th>Last observed</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in items" :key="item.id">
              <td>
                <a class="fw-semibold" :href="`#entitlements/${item.id}`">{{ item.name }}</a
                ><span v-if="item.privileged" class="badge text-bg-warning ms-2">Privileged</span
                ><span class="d-block small text-body-secondary">{{ item.source }}</span>
              </td>
              <td><StatusBadge :status="item.status" /></td>
              <td class="small text-body-secondary">
                {{
                  item.observedAt
                    ? new Date(item.observedAt).toLocaleString()
                    : 'Observation time unknown'
                }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div
        v-if="total"
        class="d-flex flex-wrap justify-content-between align-items-center gap-2 p-3 border-top"
      >
        <span class="small text-body-secondary"
          >{{ offset + 1 }}–{{ Math.min(offset + 25, total) }} of {{ total }}</span
        >
        <div class="d-flex gap-2">
          <AppButton
            label="Previous"
            :disabled="offset === 0"
            @click="load(offset - 25)"
          /><AppButton label="Next" :disabled="offset + 25 >= total" @click="load(offset + 25)" />
        </div>
      </div>
    </template>
  </section>
</template>
<style scoped>
th,
td {
  padding: 0.75rem 1rem;
  overflow-wrap: anywhere;
}
table {
  min-width: 32rem;
}
</style>
