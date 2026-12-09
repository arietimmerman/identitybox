<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { usePagedQuery } from '../../../shared/composables/use-paged-query';
import type { ApiRequest, Page } from '../../../shared/api/api-client';

import { computed, ref } from 'vue';
import AppDialog from '../../../shared/components/AppDialog.vue';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import { targetKey, type CatalogTarget } from '../catalog';
const props = defineProps<{
  modelValue: CatalogTarget[];
  request: ApiRequest;
  disabled?: boolean;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: CatalogTarget[]] }>();
const opened = ref(false),
  search = ref(''),
  type = ref('all'),
  application = ref('');
const applied = ref({ search: '', type: 'all', application: '' });
const attempted = ref({ filters: { search: '', type: 'all', application: '' }, offset: 0 });
const selected = computed(() => new Set(props.modelValue.map(targetKey)));
const query = usePagedQuery<CatalogTarget, Page<CatalogTarget> & { filters: typeof applied.value }>(
  {
    limit: 50,
    errorMessage: 'Unable to load requestable access',
    fetch: async (offset) => {
      const filters = attempted.value.filters;
      const page = await props.request<Page<CatalogTarget>>(
        `access-requests/catalog-page?${new URLSearchParams({ ...filters, offset: String(offset) })}`,
      );
      return { ...page, filters };
    },
    onPage: (page) => {
      applied.value = page.filters;
    },
  },
);
const { items, total, offset, busy: loading, error } = query;
function load(
  offset = 0,
  filters = {
    search: search.value.trim(),
    type: type.value,
    application: type.value === 'role' ? '' : application.value.trim(),
  },
) {
  attempted.value = { filters, offset };
  return query.load(offset);
}
function open() {
  opened.value = true;
  void load();
}
function close() {
  opened.value = false;
  query.cancel();
}
function toggle(item: CatalogTarget) {
  if (props.disabled) return;
  if (selected.value.has(targetKey(item)))
    emit(
      'update:modelValue',
      props.modelValue.filter((target) => targetKey(target) !== targetKey(item)),
    );
  else if (props.modelValue.length < 20) emit('update:modelValue', [...props.modelValue, item]);
}
function page(pageOffset: number) {
  void load(pageOffset, applied.value);
}
</script>
<template>
  <AppButton :disabled="disabled" @click="open" label="Browse access" />
  <p class="small text-body-secondary mt-2" role="status">
    {{ modelValue.length }} of 20 access items selected
  </p>
  <ul v-if="modelValue.length" class="list-group list-group-flush mt-3">
    <li
      v-for="target in modelValue"
      :key="targetKey(target)"
      class="list-group-item d-flex align-items-center justify-content-between gap-3 px-0"
    >
      <div class="text-break">
        <strong>{{ target.name }}</strong
        ><small class="d-block text-body-secondary">{{
          target.targetType === 'role'
            ? 'Role'
            : `Authorization · ${target.application || 'Application'}`
        }}</small>
      </div>
      <AppButton
        :aria-label="`Remove access ${target.name}`"
        :disabled="disabled"
        @click="toggle(target)"
        class="btn-sm flex-shrink-0"
        variant="outline-danger"
        label="Remove"
      />
    </li>
  </ul>
  <p v-else class="mb-0 text-body-secondary">
    No access selected. Browse roles and application authorizations.
  </p>
  <AppDialog :open="opened" title="Choose requestable access" size="large" @close="close">
    <p>
      Search the access available to request. Your selections stay selected across searches and
      pages.
    </p>
    <form class="row g-3 align-items-end mb-3" @submit.prevent="load()">
      <div class="col-12 col-md-5">
        <label class="form-label" for="request-access-search">Search access</label
        ><input
          id="request-access-search"
          v-model="search"
          type="search"
          class="form-control"
          maxlength="200"
          placeholder="Name or description"
        />
      </div>
      <div class="col-12 col-md-3">
        <label class="form-label" for="request-access-type">Access type</label
        ><select id="request-access-type" v-model="type" class="form-select">
          <option value="all">All access</option>
          <option value="role">Roles</option>
          <option value="authorization">Authorizations</option>
        </select>
      </div>
      <div v-if="type !== 'role'" class="col-12 col-md-4">
        <label class="form-label" for="request-access-application"
          >Application <span class="form-text">Optional</span></label
        ><input
          id="request-access-application"
          v-model="application"
          class="form-control"
          type="search"
          maxlength="200"
          placeholder="Application name"
        />
      </div>
      <div class="col-12 d-flex flex-wrap align-items-center gap-3">
        <AppButton :disabled="loading" type="submit" label="Search catalog" /><span
          class="small text-body-secondary"
          role="status"
          >{{ modelValue.length }} of 20 access items selected</span
        >
      </div>
    </form>
    <p v-if="modelValue.length >= 20" class="alert alert-info" role="status">
      You have selected 20 items. Remove an item to select another.
    </p>
    <div class="border rounded" :aria-busy="loading">
      <p v-if="loading" class="text-body-secondary p-3 mb-0" role="status">Loading access…</p>
      <div v-else-if="error" class="p-3">
        <p class="alert alert-danger" role="alert">{{ error }}</p>
        <AppButton @click="load(attempted.offset, attempted.filters)" label="Retry" />
      </div>
      <div v-else-if="!items.length" class="p-4 text-center text-body-secondary">
        <h3 class="fs-6">No requestable access found</h3>
        <p class="mb-0">
          Try different filters, or contact your administrator if the access you need is
          unavailable.
        </p>
      </div>
      <ul v-else class="list-group list-group-flush">
        <li v-for="target in items" :key="targetKey(target)" class="list-group-item">
          <label class="d-flex align-items-start gap-3 mb-0"
            ><input
              class="form-check-input flex-shrink-0"
              type="checkbox"
              :checked="selected.has(targetKey(target))"
              :disabled="disabled || (!selected.has(targetKey(target)) && modelValue.length >= 20)"
              @change="toggle(target)"
            /><span class="text-break"
              ><strong>{{ target.name }}</strong
              ><small class="d-block text-body-secondary">{{
                target.targetType === 'role'
                  ? 'Role'
                  : `Authorization · ${target.application || 'Application'}`
              }}</small
              ><small v-if="target.description" class="d-block mt-1">{{
                target.description
              }}</small></span
            ></label
          >
        </li>
      </ul>
      <DirectoryPager
        :total="total"
        :offset="offset"
        :count="items.length"
        :disabled="loading || !!error"
        label="Requestable access pages"
        @page="page"
      />
    </div>
    <template #footer
      ><span class="small text-body-secondary me-auto"
        >Selections are kept when you close the catalog.</span
      ><AppButton @click="close" variant="primary" label="Done"
    /></template>
  </AppDialog>
</template>
