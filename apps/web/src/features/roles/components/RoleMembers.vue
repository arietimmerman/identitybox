<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { usePagedQuery } from '../../../shared/composables/use-paged-query';
import type { ApiRequest, Page } from '../../../shared/api/api-client';

import { ref, watch } from 'vue';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
type Assignment = {
  id: string;
  identity: { id: string; displayName: string; email: string | null };
  source: string;
  reason: string | null;
  validFrom: string;
  validUntil: string | null;
};
const props = defineProps<{
  roleId: string;
  automatic: boolean;
  request: ApiRequest;
}>();
const identityCount = ref(0),
  roleIdentityCount = ref(0),
  search = ref(''),
  appliedSearch = ref('');
const query = usePagedQuery<
  Assignment,
  Page<Assignment> & { identityCount: number; roleIdentityCount: number; term: string }
>({
  limit: 50,
  errorMessage: 'Unable to load role members',
  fetch: async (offset) => {
    const term = search.value.trim();
    const page = await props.request<
      Page<Assignment> & { identityCount: number; roleIdentityCount: number }
    >(
      `roles/${encodeURIComponent(props.roleId)}/members?${new URLSearchParams({ search: term, offset: String(offset) })}`,
    );
    return { ...page, term };
  },
  onPage: (page) => {
    identityCount.value = page.identityCount;
    roleIdentityCount.value = page.roleIdentityCount;
    appliedSearch.value = page.term;
  },
});
const { items, total, offset, busy: loading, error } = query;
const load = (offset = 0) => query.load(offset);
const date = (value: string) => new Date(value).toLocaleDateString();
function page(pageOffset: number) {
  search.value = appliedSearch.value;
  void load(pageOffset);
}
watch(
  () => props.roleId,
  () => {
    search.value = '';
    items.value = [];
    total.value = 0;
    roleIdentityCount.value = 0;
    offset.value = 0;
    void load();
  },
  { immediate: true },
);
</script>
<template>
  <section class="card" :aria-busy="loading">
    <div class="p-3 border-bottom">
      <h2 class="fs-5 mb-3">
        {{ automatic ? 'Matching identities' : 'Members' }}
        <span class="badge rounded-pill text-bg-secondary ms-2">{{
          roleIdentityCount.toLocaleString()
        }}</span>
      </h2>
      <p>
        Current role assignments show intended access. Rule assignments update in the background.
        Each assignment is shown separately.
      </p>
      <form class="d-flex flex-wrap align-items-end gap-2" @submit.prevent="load()">
        <div>
          <label class="form-label" for="role-member-search">Find a member</label
          ><input
            id="role-member-search"
            v-model="search"
            class="form-control"
            type="search"
            maxlength="200"
            placeholder="Name or email"
          />
        </div>
        <AppButton :disabled="loading" type="submit" label="Search members" /><AppButton
          v-if="search || appliedSearch"
          :disabled="loading"
          @click="
            search = '';
            load();
          "
          label="Clear search"
        />
      </form>
    </div>
    <p v-if="loading" class="p-4 mb-0 text-body-secondary" role="status">Loading assignments…</p>
    <div v-else-if="error" class="p-3">
      <p class="alert alert-danger" role="alert">{{ error }}</p>
      <AppButton @click="load(offset)" label="Retry" />
    </div>
    <div v-else-if="!items.length" class="text-center text-body-secondary p-4">
      <h3 class="fs-6">{{ appliedSearch ? 'No matching members' : 'No members yet' }}</h3>
      <p class="mb-0">
        {{
          appliedSearch
            ? 'Try a different name or email address.'
            : 'Members appear here when identities are assigned this role.'
        }}
      </p>
    </div>
    <template v-else>
      <p class="small text-body-secondary px-3 pt-3 mb-2" role="status">
        {{ total.toLocaleString() }} current assignments for
        {{ identityCount.toLocaleString() }} identities{{
          appliedSearch ? ' matching your search' : ''
        }}.
      </p>
      <div class="table-responsive">
        <table class="table align-top mb-0">
          <thead>
            <tr>
              <th>Identity</th>
              <th>Assignment source</th>
              <th>Validity</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="member in items" :key="member.id">
              <td>
                <a :href="`#identities/${encodeURIComponent(member.identity.id)}`">{{
                  member.identity.displayName
                }}</a
                ><small class="d-block text-body-secondary mt-1">{{
                  member.identity.email || 'No email address'
                }}</small>
              </td>
              <td>
                <span class="small text-capitalize">{{ member.source.replace(/[-_]/g, ' ') }}</span>
              </td>
              <td class="small text-nowrap">
                <div>
                  From <time :datetime="member.validFrom">{{ date(member.validFrom) }}</time>
                </div>
                <div v-if="member.validUntil">
                  Until <time :datetime="member.validUntil">{{ date(member.validUntil) }}</time>
                </div>
                <span v-else class="text-body-secondary">No expiry</span>
              </td>
              <td class="text-wrap">{{ member.reason || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
    <DirectoryPager
      :total="total"
      :offset="offset"
      :count="items.length"
      :disabled="loading || !!error"
      label="Role assignment pages"
      @page="page"
    />
  </section>
</template>
