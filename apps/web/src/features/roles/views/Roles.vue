<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import EditorActions from '../../../shared/components/EditorActions.vue';
import FormField from '../../../shared/components/FormField.vue';
import { useDraft } from '../../../shared/composables/use-draft';
import HistoryLink from '../../../shared/components/HistoryLink.vue';
import { usePagedQuery } from '../../../shared/composables/use-paged-query';
import type { ApiRequest } from '../../../shared/api/api-client';

import {
  objectTypes,
  entitlementAcceptsAccount,
  type ApplicationObjectType,
} from '../../../../../api/src/contracts/application-object-types';
import IdentityFilterEditor from '../../../shared/components/IdentityFilterEditor.vue';
import { empty, type Filter } from '../../../shared/query-model';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import RoleMembers from '../components/RoleMembers.vue';
import PagedSelectionDialog from '../../../shared/components/PagedSelectionDialog.vue';
import { useAsyncResource } from '../../../shared/composables/use-async-resource';
import { useMutation } from '../../../shared/composables/use-mutation';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import WorkflowBindings from '../../access-requests/components/WorkflowBindings.vue';
import RoleGeneralEditor from '../components/RoleGeneralEditor.vue';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type { RoleRule as Rule } from '../../../../../api/src/contracts/role-rule';
type Role = {
  eligibleIdentityTypes: string[];
  id: string;
  name: string;
  description: string | null;
  kind: string;
  status: string;
  ownerIdentityId: string | null;
  ownerWorkgroupId: string | null;
  assignmentRule: Rule | null;
  createdAt: string;
  version: number;
};
type AuthorizationOption = {
  accountType?: string | null;
  id: string;
  name: string;
  kind: string;
  application: { id: string; name: string };
};
type Detail = Role & {
  includedRoles: Role[];
  matchingIdentityCount: number;
  authorizations: {
    id: string;
    name: string;
    kind: string;
    accountType?: string | null;
    application: { id: string; name: string } | null;
  }[];
};
const ruleFilter = ref<Filter>(empty());
const props = defineProps<{
  request: ApiRequest;
}>();
const roles = ref<
    (Role & {
      authorizationCount: number;
      includedRoleCount: number;
      matchingIdentityCount: number;
    })[]
  >([]),
  selected = ref<Detail | null>(null),
  selectedAuthorizations = ref<AuthorizationOption[]>([]);
const accountConfigs = ref<Record<string, Parameters<typeof objectTypes>[0]>>({});
function compatibleAccounts(item: AuthorizationOption) {
  return (accountTypesByApp.value[item.application.id] ?? []).filter((type) =>
    entitlementAcceptsAccount(accountConfigs.value[item.application.id] ?? {}, item.kind, type.key),
  );
}
const accountTypesByApp = ref<Record<string, ApplicationObjectType[]>>({});
const accountTypeErrors = ref<Record<string, string>>({});
watch(
  () => [...new Set(selectedAuthorizations.value.map((item) => item.application.id))],
  async (ids) => {
    await Promise.all(
      ids
        .filter((id) => id && !accountTypesByApp.value[id])
        .map(async (id) => {
          try {
            const app = await props.request<{ connectorConfig: Parameters<typeof objectTypes>[0] }>(
              `applications/${id}`,
            );
            accountConfigs.value[id] = app.connectorConfig;
            accountTypesByApp.value[id] = objectTypes(app.connectorConfig).accounts;
            delete accountTypeErrors.value[id];
          } catch {
            accountTypeErrors.value[id] = 'Unable to load account types.';
          }
        }),
    );
  },
);
const roleDirectorySearch = ref('');
const catalogApplications = ref<{ id: string; name: string }[]>([]),
  catalogApplicationId = ref(''),
  pickerOpen = ref(false);
const error = ref(''),
  notice = ref(''),
  creating = ref(false);
const identityTypes = ref<{ key: string; displayName: string }[]>([]);
const form = ref({
  eligibleIdentityTypes: [] as string[],
  name: '',
  description: '',
  kind: 'business',
  status: 'active',
  ownerIdentityId: '',
  ownerWorkgroupId: '',
  ruleType: 'none',
  code: 'return identity.attributes.department === "Finance";',
});
const editorTab = ref<'general' | 'access' | 'assignment'>('general');
const roleForm = ref<HTMLFormElement>();
async function submitRole() {
  const element = roleForm.value;
  if (!element) return;
  if (!element.checkValidity()) {
    const invalid = element.querySelector('input:invalid, select:invalid, textarea:invalid');
    const panel = invalid?.closest<HTMLElement>('[data-role-tab]');
    editorTab.value = (panel?.dataset.roleTab as typeof editorTab.value) || 'general';
    await nextTick();
    element.reportValidity();
    return;
  }
  await save();
}
const selectedRoles = ref<Role[]>([]),
  rolePickerOpen = ref(false);
const selectedId = computed(() => selected.value?.id ?? '');
const matchingIdentityCount = computed(() => selected.value?.matchingIdentityCount ?? 0);
const selectedAuthorizationIds = computed(() =>
  selectedAuthorizations.value.map((item) => item.id),
);
const draftSnapshot = computed(() =>
  JSON.stringify({
    form: form.value,
    ruleFilter: ruleFilter.value,
    authorizations: selectedAuthorizations.value
      .map((item) => [item.id, item.accountType ?? null])
      .sort(),
    includedRoles: selectedRoles.value.map((role) => role.id).sort(),
  }),
);
const roleDraft = useDraft(() => draftSnapshot.value);
const { dirty } = roleDraft;
function route() {
  detailResource.invalidate();
  const match = location.hash.match(/^#roles\/([^/]+)$/);
  if (!match) {
    if (selected.value) void load();
    selected.value = null;
    creating.value = false;
    return;
  }
  const id = decodeURIComponent(match[1]);
  if (selected.value?.id !== id) void loadDetail(id);
}
function open(id = '') {
  creating.value = false;
  notice.value = '';
  error.value = '';
  location.hash = id ? `roles/${encodeURIComponent(id)}` : 'roles';
}
const directoryQuery = usePagedQuery<
  Role & { authorizationCount: number; includedRoleCount: number; matchingIdentityCount: number }
>({
  limit: 50,
  errorMessage: 'Unable to load roles',
  fetch: (offset) =>
    props.request(
      `roles/directory?${new URLSearchParams({ search: roleDirectorySearch.value.trim(), offset: String(offset) })}`,
    ),
  onPage: (page) => {
    roles.value = page.items;
  },
});
const { total: roleTotal, offset: roleOffset } = directoryQuery;
const detailResource = useAsyncResource<Detail>('Unable to load role');
const busy = computed(() => directoryQuery.busy.value || detailResource.busy.value);
watch([directoryQuery.error, detailResource.error], (values) => {
  error.value = values.find(Boolean) ?? '';
});
const load = (offset = roleOffset.value) => directoryQuery.load(offset);
function fetchRoles(search: string, offset: number) {
  return props.request<import('../../../shared/api/api-client').Page<Role>>(
    `roles/directory?${new URLSearchParams({ search, offset: String(offset), ...(selectedId.value ? { excludeId: selectedId.value } : {}) })}`,
  );
}
function toggleRolePicker() {
  rolePickerOpen.value = !rolePickerOpen.value;
}
function toggleRole(role: Role) {
  selectedRoles.value = selectedRoles.value.some((item) => item.id === role.id)
    ? selectedRoles.value.filter((item) => item.id !== role.id)
    : [...selectedRoles.value, role];
}
async function loadDetail(id: string) {
  creating.value = false;
  const role = await detailResource.load(() =>
    props.request<Detail>(`roles/${encodeURIComponent(id)}?includeMembers=false`),
  );
  if (role) {
    selected.value = role;
    fill(role);
  }
}
function fill(role?: Role) {
  editorTab.value = 'general';
  ruleFilter.value =
    role?.assignmentRule?.type === 'filter'
      ? JSON.parse(JSON.stringify(role.assignmentRule.filter))
      : empty();
  form.value = {
    eligibleIdentityTypes: role?.eligibleIdentityTypes ?? [],
    name: role?.name ?? '',
    description: role?.description ?? '',
    kind: role?.kind ?? 'business',
    status: role?.status ?? 'active',
    ownerIdentityId: role?.ownerIdentityId ?? '',
    ownerWorkgroupId: role?.ownerWorkgroupId ?? '',
    ruleType: role?.assignmentRule?.type ?? 'none',
    code:
      role?.assignmentRule?.type === 'javascript'
        ? role.assignmentRule.code
        : 'return identity.attributes.department === "Finance";',
  };
  selectedAuthorizations.value =
    selected.value?.authorizations.map((item) => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
      accountType: item.accountType ?? null,
      application: item.application ?? { id: '', name: 'Unknown application' },
    })) ?? [];
  selectedRoles.value = role ? [...(selected.value?.includedRoles ?? [])] : [];
  rolePickerOpen.value = false;
  roleDraft.remember();
}
async function prepare() {
  try {
    catalogApplications.value = await props.request<{ id: string; name: string }[]>(
      'applications/authorization-applications',
    );
  } catch {
    /* options are optional for viewing */
  }
}
function fetchAuthorizations(search: string, offset: number) {
  return props.request<import('../../../shared/api/api-client').Page<AuthorizationOption>>(
    `applications/entitlement-options?${new URLSearchParams({ search, offset: String(offset), applicationId: catalogApplicationId.value })}`,
  );
}
function openAuthorizationPicker() {
  pickerOpen.value = true;
}
function toggleAuthorization(item: AuthorizationOption) {
  selectedAuthorizations.value = selectedAuthorizations.value.some(
    (selected) => selected.id === item.id,
  )
    ? selectedAuthorizations.value.filter((selected) => selected.id !== item.id)
    : [...selectedAuthorizations.value, item];
}
const mutation = useMutation('Unable to save role', error, notice);
const { busy: saving } = mutation;
async function save() {
  await mutation.run(async () => {
    const assignmentRule =
      form.value.ruleType === 'none'
        ? null
        : form.value.ruleType === 'filter'
          ? { type: 'filter', filter: ruleFilter.value }
          : { type: 'javascript', code: form.value.code };
    const body = {
      eligibleIdentityTypes: form.value.eligibleIdentityTypes,
      name: form.value.name,
      description: form.value.description || null,
      kind: form.value.kind,
      status: form.value.status,
      ownerIdentityId: form.value.ownerIdentityId || null,
      ownerWorkgroupId: form.value.ownerWorkgroupId || null,
      assignmentRule,
      authorizationIds: selectedAuthorizationIds.value,
      authorizationAccountTypes: Object.fromEntries(
        selectedAuthorizations.value.map((item) => [item.id, item.accountType || null]),
      ),
      includedRoleIds: selectedRoles.value.map((role) => role.id),
      ...(selected.value ? { version: selected.value.version } : {}),
    };
    const result = await props.request<Role>(
      selected.value ? `roles/${selected.value.id}` : 'roles',
      body,
      selected.value ? 'PUT' : 'POST',
    );
    if (!selected.value) open(result.id);
    await loadDetail(result.id);
    await load();
    notice.value = `Role saved. ${selected.value?.assignmentRule ? 'Matching identities will update in the background.' : 'This role is manual.'}`;
  });
}
onMounted(() => {
  void props
    .request<{ key: string; displayName: string }[]>('identity-configuration/types')
    .then((types) => {
      identityTypes.value = types;
    })
    .catch((e) => {
      error.value = e.message;
    });
  void load();
  void prepare();
  route();
  window.addEventListener('hashchange', route);
});
onUnmounted(() => {
  window.removeEventListener('hashchange', route);
});
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4 roles-page">
    <template v-if="!selectedId && !creating"
      ><WorkspaceHeading>Roles</WorkspaceHeading>
      <p class="text-body-secondary mb-4">
        Bundle application authorizations and nested roles, and assign roles to identities through
        rules.
      </p></template
    >
    <template v-else
      ><AppButton @click="open()" type="submit" label="← All roles" />
      <div class="d-flex flex-wrap align-items-start justify-content-between gap-3 my-4 text-break">
        <div>
          <WorkspaceHeading>{{ selected?.name || 'Create a role' }}</WorkspaceHeading>
          <HistoryLink v-if="selected" type="roles" :object-id="selected.id" />
          <p>
            {{
              selected
                ? 'Manage ownership, assignment rules and the access this role provides.'
                : 'Define a role to bring related application access together.'
            }}
          </p>
        </div>
        <StatusBadge v-if="selected" :status="selected.status" />
      </div>
      <div v-if="selected" class="row g-0 border rounded bg-body">
        <div class="col-6 col-lg-3 p-3 d-flex flex-column gap-2">
          <span class="small text-body-secondary">Members</span
          ><strong>{{ matchingIdentityCount.toLocaleString() }}</strong>
        </div>
        <div class="col-6 col-lg-3 p-3 d-flex flex-column gap-2">
          <span class="small text-body-secondary">Authorizations</span
          ><strong>{{ selected.authorizations.length.toLocaleString() }}</strong>
        </div>
        <div class="col-6 col-lg-3 p-3 d-flex flex-column gap-2">
          <span class="small text-body-secondary">Assignment</span
          ><strong>{{ selected.assignmentRule ? 'Automatic' : 'Manual' }}</strong>
        </div>
        <div class="col-6 col-lg-3 p-3 d-flex flex-column gap-2">
          <span class="small text-body-secondary">Created</span
          ><strong>{{ new Date(selected.createdAt).toLocaleDateString() }}</strong>
        </div>
      </div></template
    >
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <template v-if="!selectedId && !creating"
      ><div class="d-flex flex-wrap align-items-center justify-content-between gap-3 my-3">
        <span>{{ roleTotal.toLocaleString() }} roles</span>
        <div class="d-flex flex-wrap gap-2">
          <AppButton
            :disabled="busy"
            @click="load(roleOffset)"
            :label="busy ? 'Refreshing…' : 'Refresh counts'"
          /><AppButton
            @click="
              creating = true;
              fill();
            "
            type="submit"
            variant="primary"
            label="＋ Create role"
          />
        </div>
      </div>
      <form class="d-flex flex-wrap align-items-end gap-2 mb-3" @submit.prevent="load(0)">
        <div>
          <label class="form-label" for="role-directory-search">Search roles</label
          ><input
            id="role-directory-search"
            class="form-control"
            v-model="roleDirectorySearch"
            type="search"
            maxlength="200"
            placeholder="Name or description"
          />
        </div>
        <AppButton :disabled="busy" type="submit" label="Search" />
      </form>
      <section class="card">
        <div class="p-3 border-bottom">
          <h2 class="fs-5 mb-3">
            Role catalog
            <span class="badge rounded-pill text-bg-secondary ms-2">{{
              roleTotal.toLocaleString()
            }}</span>
          </h2>
          <p>
            Counts show direct links and identities with current assignments. Rule assignments
            update in the background.
          </p>
        </div>
        <div v-if="busy" class="text-center text-body-secondary p-4 p-md-5">Loading roles…</div>
        <div v-else-if="!roles.length" class="text-center text-body-secondary p-4 p-md-5">
          <h3 class="fs-6 mb-2">
            {{ roleDirectorySearch ? 'No matching roles' : 'No roles yet' }}
          </h3>
          <p>
            {{
              roleDirectorySearch
                ? 'Try another name or description.'
                : 'Create a role to begin organizing access.'
            }}
          </p>
        </div>
        <div v-else class="table-responsive">
          <table class="table align-top">
            <thead>
              <tr>
                <th>Role</th>
                <th>Kind</th>
                <th>Status</th>
                <th title="Directly linked authorizations">Authorizations</th>
                <th title="Directly included roles">Included roles</th>
                <th
                  title="Distinct identities with current stored assignments, from rules or approved requests"
                >
                  Matching identities
                </th>
                <th>Assignment rule</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="role in roles" :key="role.id">
                <td>
                  <a :href="`#roles/${encodeURIComponent(role.id)}`">{{ role.name }}</a>
                </td>
                <td>{{ role.kind }}</td>
                <td><StatusBadge :status="role.status" /></td>
                <td>{{ role.authorizationCount.toLocaleString() }}</td>
                <td>{{ role.includedRoleCount.toLocaleString() }}</td>
                <td>{{ role.matchingIdentityCount.toLocaleString() }}</td>
                <td>
                  {{
                    role.assignmentRule
                      ? role.assignmentRule.type === 'filter'
                        ? 'Identity conditions'
                        : 'JavaScript'
                      : 'Manual'
                  }}
                </td>
                <td>{{ new Date(role.createdAt).toLocaleDateString() }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <DirectoryPager
          :total="roleTotal"
          :offset="roleOffset"
          :count="roles.length"
          :disabled="busy || !!error"
          label="Role directory pages"
          @page="load"
        /></section
    ></template>
    <section v-if="creating || selected" class="d-grid gap-4 mt-4">
      <form ref="roleForm" class="card" novalidate @submit.prevent="submitRole">
        <div class="p-3 border-bottom">
          <h2 class="fs-5 mb-3">Role configuration</h2>
          <p>Changes take effect when you save the role.</p>
        </div>
        <nav class="nav nav-tabs px-3 pt-3" aria-label="Role configuration sections">
          <button
            v-for="item in ['general', 'access', 'assignment'] as const"
            :key="item"
            type="button"
            class="nav-link text-capitalize"
            :class="{ active: editorTab === item }"
            :aria-pressed="editorTab === item"
            :disabled="saving"
            @click="editorTab = item"
          >
            {{ item }}
          </button>
        </nav>
        <fieldset class="border-0 p-3 p-md-4" :disabled="saving" aria-label="Role configuration">
          <RoleGeneralEditor
            v-show="editorTab === 'general'"
            v-model="form"
            :request="request"
            :disabled="saving"
          />
          <section
            v-show="editorTab === 'assignment'"
            data-role-tab="assignment"
            class="border rounded p-3 bg-body-tertiary"
          >
            <div class="d-flex flex-wrap align-items-start justify-content-between gap-3 mb-3">
              <div>
                <h3 class="fs-6 mb-2">Assignment rule</h3>
                <p>
                  Choose when this role is assigned automatically. Manual roles have no automatic
                  assignment. Request availability is configured in access request policies.
                </p>
              </div>
              <span
                class="rounded-pill px-2 py-1 small fw-semibold text-nowrap"
                :class="form.ruleType === 'none' ? 'text-bg-secondary' : 'text-bg-success'"
                >{{ form.ruleType === 'none' ? 'Manual only' : 'Automatic' }}</span
              >
            </div>
            <fieldset class="mb-3">
              <legend class="fs-6">Eligible identity types</legend>
              <p class="form-text">
                Leave all unchecked to allow every type. Included roles must support the same
                subjects.
              </p>
              <label v-for="type in identityTypes" :key="type.key" class="form-check"
                ><input
                  type="checkbox"
                  class="form-check-input"
                  v-model="form.eligibleIdentityTypes"
                  :value="type.key"
                />{{ type.displayName }}</label
              >
            </fieldset>
            <FormField
              label="Assignment method"
              label-class="form-label d-block mb-0"
              as="select"
              v-model="form.ruleType"
              ><option value="none">Manual only</option>
              <option value="filter">Match identity conditions</option>
              <option value="javascript">Use a JavaScript function</option></FormField
            >
            <IdentityFilterEditor
              v-if="form.ruleType === 'filter'"
              v-model="ruleFilter"
              :request="request"
              preview
              class="mt-3"
            />
            <label v-if="form.ruleType === 'javascript'" class="form-label d-block mt-3"
              >Function body<textarea
                class="form-control font-monospace"
                v-model="form.code"
                rows="7"
                required
                spellcheck="false"
              ></textarea
              ><small class="d-block text-body-secondary mt-1"
                >Return true to assign the role. The identity is available as <code>identity</code>,
                including its attributes.</small
              ></label
            >
          </section>
          <section v-show="editorTab === 'access'" data-role-tab="access">
            <div class="d-grid gap-3">
              <div class="border rounded p-3">
                <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
                  <div>
                    <h3 class="fs-6 mb-2">Application authorizations</h3>
                    <small class="d-block text-body-secondary mt-1"
                      >{{ selectedAuthorizations.length }} selected</small
                    >
                  </div>
                  <AppButton @click="openAuthorizationPicker" label="Browse catalog" />
                </div>
                <p v-if="!selectedAuthorizations.length" class="text-body-secondary my-3">
                  No authorizations yet. Browse the catalog to add the application access this role
                  should provide.
                </p>
                <div v-else class="selected-authorizations d-grid gap-2 overflow-auto my-3">
                  <div
                    v-for="item in selectedAuthorizations"
                    :key="item.id"
                    class="d-flex align-items-center justify-content-between gap-3 border rounded p-3"
                  >
                    <span
                      ><strong>{{ item.name }}</strong
                      ><small class="d-block text-body-secondary mt-1"
                        >{{ item.application.name }} · {{ item.kind }}</small
                      ></span
                    >
                    <label
                      v-if="
                        (accountTypesByApp[item.application.id]?.length ?? 0) > 1 ||
                        item.accountType != null ||
                        accountTypeErrors[item.application.id]
                      "
                      class="form-label mb-0"
                      >Account type<select
                        class="form-select form-select-sm"
                        v-model="item.accountType"
                        :aria-label="`Account type for ${item.name}`"
                        :disabled="saving || !accountTypesByApp[item.application.id]"
                      >
                        <option :value="null">Entitlement setting / application default</option>
                        <option
                          v-for="type in compatibleAccounts(item)"
                          :key="type.key"
                          :value="type.key"
                        >
                          {{ type.label }}
                        </option></select
                      ><small v-if="accountTypeErrors[item.application.id]" class="text-danger">{{
                        accountTypeErrors[item.application.id]
                      }}</small></label
                    >
                    <AppButton
                      :aria-label="`Remove ${item.name}`"
                      @click="toggleAuthorization(item)"
                      label="Remove"
                    />
                  </div>
                </div>
                <small class="d-block text-body-secondary mt-1"
                  >Search by authorization name and filter by application in the catalog
                  browser.</small
                >
              </div>
              <div class="border rounded p-3">
                <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
                  <div>
                    <h3 class="fs-6 mb-2">Included roles</h3>
                    <small class="d-block text-body-secondary mt-1"
                      >{{ selectedRoles.length }} selected</small
                    >
                  </div>
                  <AppButton
                    @click="toggleRolePicker"
                    :label="rolePickerOpen ? 'Done' : 'Add roles'"
                  />
                </div>
                <p>
                  Members inherit authorizations from these roles, including any roles nested
                  beneath them.
                </p>
                <div
                  v-if="selectedRoles.length"
                  class="selected-authorizations d-grid gap-2 overflow-auto my-3"
                >
                  <div
                    v-for="role in selectedRoles"
                    :key="role.id"
                    class="d-flex align-items-center justify-content-between gap-3 border rounded p-3"
                  >
                    <span
                      ><strong>{{ role.name }}</strong
                      ><small class="d-block text-body-secondary mt-1"
                        >{{ role.kind }} · {{ role.status }}</small
                      ></span
                    ><AppButton
                      :aria-label="`Remove included role ${role.name}`"
                      @click="selectedRoles = selectedRoles.filter((item) => item.id !== role.id)"
                      label="Remove"
                    />
                  </div>
                </div>
                <p v-else class="text-body-secondary my-3">No included roles.</p>
                <PagedSelectionDialog
                  :open="rolePickerOpen"
                  title="Include roles"
                  page-label="Included role pages"
                  :fetch="fetchRoles"
                  :item-key="(role) => role.id"
                  :item-label="(role) => `Include role ${role.name}`"
                  :selected-keys="selectedRoles.map((role) => role.id)"
                  :filters="selectedId"
                  multiple
                  :disabled="saving"
                  @toggle="toggleRole"
                  @close="rolePickerOpen = false"
                >
                  <template #default="{ item: role }"
                    ><strong>{{ role.name }}</strong
                    ><small>{{ role.kind }} · {{ role.status }}</small></template
                  >
                </PagedSelectionDialog>
                <small class="d-block text-body-secondary mt-1"
                  >A role cannot include itself or create a circular hierarchy. Changes take effect
                  when saved.</small
                >
              </div>
            </div>
          </section>
        </fieldset>
        <EditorActions
          :busy="saving"
          :disabled="!!selected && !dirty"
          :save-label="selected ? 'Save changes' : 'Create role'"
          :cancel-label="selected ? 'Discard changes' : 'Cancel'"
          @cancel="selected ? fill(selected) : open()"
        >
          {{
            creating
              ? 'Create the role when you are ready.'
              : dirty
                ? 'You have unsaved changes.'
                : 'All changes saved.'
          }}
          <small v-if="dirty" class="d-block"
            >Rule changes update matching identities in the background.</small
          >
        </EditorActions>
      </form>
      <WorkflowBindings
        v-if="selected"
        :key="selected.id"
        :target-id="selected.id"
        target-type="role"
        :request="request"
      />
      <RoleMembers
        v-if="selected"
        :key="`${selected.id}:${selected.version}`"
        :role-id="selected.id"
        :automatic="!!selected.assignmentRule"
        :request="request"
      />
    </section>

    <PagedSelectionDialog
      :open="pickerOpen"
      title="Add authorizations to role"
      page-label="Authorization catalog pages"
      :fetch="fetchAuthorizations"
      :item-key="(item) => item.id"
      :item-label="(item) => `Select ${item.name}`"
      :selected-keys="selectedAuthorizationIds"
      :filters="catalogApplicationId"
      multiple
      :disabled="saving"
      @toggle="toggleAuthorization"
      @close="pickerOpen = false"
    >
      <template #filters
        ><FormField
          label="Application"
          label-class="form-label d-block"
          as="select"
          v-model="catalogApplicationId"
          ><option value="">All applications</option>
          <option
            v-for="application in catalogApplications"
            :key="application.id"
            :value="application.id"
          >
            {{ application.name }}
          </option></FormField
        ></template
      >
      <template #default="{ item }"
        ><strong>{{ item.name }}</strong
        ><span>{{ item.application.name }} · {{ item.kind }}</span></template
      >
    </PagedSelectionDialog>
  </section>
</template>
<style scoped>
/* Bound selected-item lists while retaining the full selection. */
.selected-authorizations {
  max-height: 15rem;
}
</style>
