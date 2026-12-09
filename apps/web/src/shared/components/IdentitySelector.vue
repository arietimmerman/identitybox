<script setup lang="ts">
import AppButton from './AppButton.vue';
import type { ApiRequest } from '../api/api-client';

import { ref, useId, watch } from 'vue';
import PagedSelectionDialog from './PagedSelectionDialog.vue';
import { useAsyncResource } from '../composables/use-async-resource';
import type { PrincipalOption as Principal } from '../../../../api/src/contracts/directory-options';
const props = withDefaults(
  defineProps<{
    modelValue: string;
    request: ApiRequest;
    label?: string;
    title?: string;
    disabled?: boolean;
    clearOnSelect?: boolean;
    compact?: boolean;
    placeholder?: string;
    identityType?: string;
    category?: string;
    excludeId?: string;
    optionsPath?: string;
    detailPath?: string;
    includeWorkgroups?: boolean;
    modelKind?: 'identity' | 'workgroup';
  }>(),
  { label: 'Owner', title: 'Choose an identity', includeWorkgroups: false, modelKind: 'identity' },
);
const emit = defineEmits<{
  'update:modelValue': [id: string];
  'update:modelKind': [kind: 'identity' | 'workgroup'];
  select: [value: Principal | null];
}>();
const id = useId();
const opened = ref(false),
  kindFilter = ref<'all' | 'identity' | 'workgroup'>('all');
const resource = useAsyncResource<Principal | null>(
  'Unable to load selection details. You can choose another item or retry.',
);
const { data: owner, busy: ownerLoading, error: ownerError } = resource;
function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}
async function loadOwner() {
  resource.invalidate();
  owner.value = null;
  if (!props.modelValue) return;
  await resource.load(async () =>
    props.includeWorkgroups
      ? props.request<Principal>(
          `${props.detailPath ?? 'workgroups/selector-options'}/${props.modelKind}/${encodeURIComponent(props.modelValue)}`,
        )
      : {
          ...(await props.request<Omit<Principal, 'kind'>>(
            `${props.detailPath ?? 'roles/options/identities'}/${encodeURIComponent(props.modelValue)}`,
          )),
          kind: 'identity',
        },
  );
}
watch(
  () => [props.modelValue, props.modelKind, props.includeWorkgroups, props.detailPath],
  loadOwner,
  { immediate: true },
);
async function fetchOptions(search: string, offset: number) {
  const params = new URLSearchParams({ offset: String(offset) });
  if (search) params.set('search', search);
  if (props.category) params.set('category', props.category);
  if (props.excludeId) params.set('excludeId', props.excludeId);
  if (props.identityType && !props.includeWorkgroups)
    params.set('identityType', props.identityType);
  if (props.includeWorkgroups) params.set('kind', kindFilter.value);
  const path =
    props.optionsPath ??
    (props.includeWorkgroups ? 'workgroups/selector-options' : 'roles/options/identities');
  const page = await props.request<import('../api/api-client').Page<Principal>>(
    `${path}?${params}`,
  );
  return {
    ...page,
    items: page.items.map((item) => ({ ...item, kind: item.kind ?? ('identity' as const) })),
  };
}
function open() {
  kindFilter.value = 'all';
  opened.value = true;
}
function select(principal: Principal | null) {
  owner.value = props.clearOnSelect ? null : principal;
  emit('update:modelValue', props.clearOnSelect ? '' : (principal?.id ?? ''));
  emit('update:modelKind', principal?.kind ?? 'identity');
  emit('select', principal);
  opened.value = false;
}
</script>
<template>
  <div class="identity-selector">
    <span v-if="!clearOnSelect" :id="`${id}-label`" class="form-label">{{ label }}</span>
    <div v-if="compact && !clearOnSelect" class="d-flex gap-2">
      <button
        type="button"
        class="form-select text-start text-truncate identity-copy flex-grow-1"
        :disabled="disabled"
        :aria-labelledby="`${id}-action ${id}-label`"
        :id="`${id}-action`"
        :title="owner?.email || owner?.displayName"
        @click="open"
      >
        {{
          owner?.displayName ||
          (ownerLoading ? 'Loading selection…' : modelValue || placeholder || 'Select identity')
        }}
      </button>
      <AppButton
        v-if="modelValue"
        :disabled="disabled"
        :aria-label="`Clear ${label.toLowerCase()}`"
        @click="select(null)"
        label="×"
      />
    </div>
    <div
      v-else-if="!clearOnSelect"
      class="d-flex flex-wrap align-items-center gap-3 p-3 border rounded bg-body-tertiary"
    >
      <span
        class="identity-avatar rounded-circle bg-primary-subtle text-primary-emphasis small fw-semibold"
        aria-hidden="true"
        >{{ owner ? initials(owner.displayName) : '—' }}</span
      >
      <div class="identity-copy d-flex flex-column gap-1 flex-grow-1 text-break">
        <strong>{{
          owner?.displayName ||
          (ownerLoading ? 'Loading selection…' : modelValue ? 'Selected item' : 'No item selected')
        }}</strong>
        <small>{{
          owner?.kind === 'workgroup'
            ? 'Workgroup'
            : owner?.email || (modelValue ? owner?.id || modelValue : 'Choose from the directory')
        }}</small>
      </div>
      <div class="d-flex flex-wrap gap-2 ms-auto">
        <AppButton
          :disabled="disabled"
          :aria-labelledby="`${id}-action ${id}-label`"
          :id="`${id}-action`"
          @click="open"
          :label="modelValue ? 'Change' : includeWorkgroups ? 'Select' : 'Select identity'"
        /><AppButton
          v-if="modelValue"
          :disabled="disabled"
          :aria-label="`Clear ${label.toLowerCase()}`"
          @click="select(null)"
          label="Clear"
        />
      </div>
    </div>
    <button
      v-else
      type="button"
      class="btn btn-outline-secondary"
      :id="`${id}-action`"
      :aria-label="`Select identity ${label}`"
      :disabled="disabled"
      @click="open"
    >
      <slot name="action-label">{{ label }}</slot>
    </button>
    <p v-if="ownerError" class="alert alert-danger" role="alert">
      {{ ownerError }}
      <AppButton :disabled="disabled" @click="loadOwner()" label="Retry" />
    </p>
    <PagedSelectionDialog
      :open="opened"
      :title="title"
      :fetch="fetchOptions"
      :item-key="(item) => `${item.kind}:${item.id}`"
      :item-label="(item) => `Select ${item.kind} ${item.displayName}, ${item.email || item.id}`"
      :selected-keys="[`${modelKind}:${modelValue}`]"
      :filters="[kindFilter, identityType, category, excludeId, optionsPath, includeWorkgroups]"
      :search-label="includeWorkgroups ? 'Search identities and workgroups' : 'Search identities'"
      :disabled="disabled"
      @select="select"
      @close="opened = false"
    >
      <template #filters>
        <nav v-if="includeWorkgroups" class="d-flex gap-2 my-3" aria-label="Filter selection type">
          <AppButton
            v-for="kind in ['all', 'identity', 'workgroup'] as const"
            :key="kind"
            :aria-pressed="kindFilter === kind"
            @click="kindFilter = kind"
            :label="kind === 'all' ? 'All' : kind === 'identity' ? 'Identities' : 'Workgroups'"
          />
        </nav>
      </template>
      <template #default="{ item: principal, selected }">
        <span
          class="identity-avatar rounded-circle bg-primary-subtle text-primary-emphasis small fw-semibold"
          aria-hidden="true"
          >{{ initials(principal.displayName) }}</span
        >
        <span class="identity-copy d-flex flex-column flex-grow-1 text-break"
          ><strong>{{ principal.displayName }}</strong
          ><small>{{
            principal.kind === 'workgroup' ? 'Workgroup' : principal.email || 'No email address'
          }}</small
          ><small>ID: {{ principal.id }}</small></span
        >
        <span>{{ selected ? '✓ Selected' : 'Select →' }}</span>
      </template>
    </PagedSelectionDialog>
  </div>
</template>
<style scoped>
.identity-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.5rem;
  height: 2.5rem;
  flex: 0 0 2.5rem;
  line-height: 1;
}
.identity-copy {
  min-width: 0;
}
</style>
