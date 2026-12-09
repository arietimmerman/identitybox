<script setup lang="ts">
import AppDialog from '../../../shared/components/AppDialog.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { onMounted, onUnmounted, ref } from 'vue';
const props = defineProps<{
  identityId: string;
  request: ApiRequest;
}>();
type Role = {
  effective: boolean;
  ineffectiveReason: 'identity_type_ineligible' | null;
  id: string;
  roleId: string;
  name: string;
  source: string;
  requestId?: string | null;
  reason: string | null;
  validFrom: string;
  validUntil: string | null;
  total: number;
  observed: number;
};
type AssignmentReason = {
  id: string;
  type: 'role' | 'authorization';
  roleId: string | null;
  name: string;
  source: string;
  reason: string | null;
  validFrom: string;
  validUntil: string | null;
};
type Access = {
  reasons: AssignmentReason[];
  provisioning: {
    action: string;
    status: string;
    fulfillment: string;
    createdAt: string;
    error: string | null;
  } | null;
  id: string;
  name: string;
  application: string;
  authorizationStatus: string;
  privileged: boolean;
  desired: boolean;
  state: string;
  active: number;
  observedAt: string | null;
  accounts: { username: string; status: string; observedAt: string; source: string }[];
};
type Result = {
  summary: {
    desired: number;
    observed: number;
    missing: number;
    unassigned: number;
    roles: number;
  };
  total: number;
  items: (Role | Access)[];
};
const data = ref<Result | null>(null),
  busy = ref(false),
  error = ref('');
const selected = ref<Access | null>(null);
const view = ref('access'),
  search = ref(''),
  state = ref('all'),
  offset = ref(0);
const roleFilter = ref<{ id: string; name: string } | null>(null);
const removalSelection = ref<string[]>([]);
function removableAssignments(item: Role | Access): string[] {
  if ('roleId' in item) return item.source === 'assignment-rule' ? [] : [item.id];
  return item.reasons
    .filter((r) => r.type === 'authorization' && r.source !== 'assignment-rule')
    .map((r) => r.id);
}
function toggleRemoval(item: Role | Access, checked: boolean) {
  const ids = removableAssignments(item);
  removalSelection.value = checked
    ? [...new Set([...removalSelection.value, ...ids])]
    : removalSelection.value.filter((id) => !ids.includes(id));
}
function requestRemoval() {
  const query = new URLSearchParams({
    action: 'remove',
    identityId: props.identityId,
    assignments: removalSelection.value.join(','),
  });
  location.hash = '#access-requests?' + query;
}
let generation = 0;
const states: Record<string, string> = {
  observed: '✓ Present on active account',
  missing: '⚠ Not observed',
  inactive: '⚠ Inactive account only',
  unassigned: '! Outside desired access',
};
function origin(source: string) {
  return source === 'assignment-rule'
    ? 'Automatic · assignment rule'
    : source === 'manual'
      ? 'Manual'
      : `Assigned · ${source.replaceAll('-', ' ')}`;
}
async function load(reset = false) {
  if (reset) offset.value = 0;
  selected.value = null;
  const current = ++generation;
  busy.value = true;
  error.value = '';
  try {
    const query = new URLSearchParams({
      view: view.value,
      search: search.value,
      state: state.value,
      offset: String(offset.value),
      limit: '25',
    });
    if (roleFilter.value && view.value === 'access') query.set('roleId', roleFilter.value.id);
    const result = await props.request<Result>(
      `identities/${encodeURIComponent(props.identityId)}/access?${query}`,
    );
    if (current === generation) data.value = result;
  } catch (e) {
    if (current === generation)
      error.value = e instanceof Error ? e.message : 'Unable to compare access';
  } finally {
    if (current === generation) busy.value = false;
  }
}
function select(nextView: string, nextState = 'all') {
  roleFilter.value = null;
  view.value = nextView;
  state.value = nextState;
  search.value = '';
  void load(true);
}
function drill(role: Role) {
  view.value = 'access';
  state.value = 'all';
  search.value = '';
  roleFilter.value = { id: role.roleId, name: role.name };
  void load(true);
}
function page(delta: number) {
  offset.value += delta * 25;
  void load();
}
onMounted(() => void load());
onUnmounted(() => generation++);
</script>

<template>
  <section aria-label="Desired and actual access">
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
      <div>
        <h2 class="fs-4 mb-1">Access</h2>
        <p class="small text-body-secondary mb-0">
          Desired assignments compared with collected account access.
        </p>
      </div>
      <AppButton :disabled="busy" @click="load()" type="submit" label="Refresh" />
    </div>
    <div class="card access-card">
      <div class="p-3 border-bottom bg-body-tertiary">
        <nav class="nav mb-4 access-tabs" aria-label="Access views">
          <button
            type="button"
            class="nav-link"
            :class="{ active: view === 'access' }"
            :aria-pressed="view === 'access'"
            @click="select('access')"
          >
            Entitlements
            <span v-if="data" class="access-tab-count">{{
              data.summary.desired + data.summary.unassigned
            }}</span>
          </button>
          <button
            type="button"
            class="nav-link"
            :class="{ active: view === 'roles' }"
            :aria-pressed="view === 'roles'"
            @click="select('roles')"
          >
            Roles <span v-if="data" class="access-tab-count">{{ data.summary.roles }}</span>
          </button>
        </nav>
        <p v-if="roleFilter || search" class="small text-body-secondary">
          Counts cover all access for this identity.
        </p>
        <p v-if="roleFilter" class="small">
          Entitlements from <strong>{{ roleFilter.name }}</strong>
          <AppButton
            @click="
              roleFilter = null;
              load(true);
            "
            class="btn-sm ms-2"
            type="submit"
            label="Clear role filter"
          />
        </p>
        <form class="d-flex flex-wrap gap-2" @submit.prevent="load(true)">
          <FormField
            label="Search"
            label-class="flex-grow-1"
            v-model="search"
            type="search"
            maxlength="200"
            :placeholder="view === 'roles' ? 'Role name' : 'Entitlement or application'"
          />
          <FormField label="Show" label-class="" as="select" v-model="state" @change="load(true)"
            ><option value="all">All</option>
            <option value="attention">Differences</option>
            <template v-if="view === 'access'">
              <option value="desired">Desired access</option>
              <option value="gap">Desired access missing</option>
              <option value="observed">In sync</option>
              <option value="missing">Not observed</option>
              <option value="inactive">Inactive account only</option>
              <option value="unassigned">Outside desired access</option>
            </template></FormField
          >
          <AppButton
            :disabled="busy"
            class="align-self-end"
            type="submit"
            variant="outline-primary"
            label="Search"
          />
        </form>
      </div>
      <p v-if="error" class="alert alert-danger m-3" role="alert">
        {{ error }} <AppButton @click="load()" type="submit" label="Retry" />
      </p>
      <p v-if="busy" class="p-3" role="status">Loading access comparison…</p>
      <template v-else-if="data && !error">
        <p v-if="!data.items.length" class="text-body-secondary p-4 mb-0">
          {{
            search || state !== 'all'
              ? 'No results match these filters.'
              : view === 'roles'
                ? 'No effective role assignments. Direct assignments and observed access are shown in Entitlements.'
                : 'No desired or observed entitlements.'
          }}
        </p>
        <div
          v-if="removalSelection.length"
          class="d-flex align-items-center gap-3 p-3 border-bottom"
        >
          <span class="small">{{ removalSelection.length }} assignments selected</span>
          <AppButton label="Request removal" variant="outline-danger" @click="requestRemoval" />
          <AppButton label="Clear" @click="removalSelection = []" />
        </div>
        <p v-if="data.items.length" class="small text-body-secondary px-3 pt-3 mb-2">
          Select assignments to request removal. Rule-managed and inherited access must be changed
          at its source.
        </p>
        <div v-if="data.items.length" class="table-responsive">
          <table class="table align-middle mb-0 access-table">
            <thead>
              <tr v-if="view === 'roles'">
                <th>Role</th>
                <th>Source</th>
                <th>Entitlement coverage</th>
                <th>Validity</th>
              </tr>
              <tr v-else>
                <th>Entitlement</th>
                <th>Desired</th>
                <th>Observed access</th>
              </tr>
            </thead>
            <tbody v-if="view === 'roles'">
              <tr v-for="role in data.items as Role[]" :key="role.id">
                <td>
                  <input
                    type="checkbox"
                    class="form-check-input me-2"
                    :aria-label="`Select ${role.name} for removal`"
                    :disabled="!removableAssignments(role).length"
                    :checked="
                      removableAssignments(role).some((id) => removalSelection.includes(id))
                    "
                    @change="toggleRemoval(role, ($event.target as HTMLInputElement).checked)"
                  />
                  <a class="fw-semibold text-decoration-none" :href="`#roles/${role.roleId}`">{{
                    role.name
                  }}</a>
                </td>
                <td>
                  <span
                    class="badge"
                    :class="
                      role.source === 'assignment-rule' ? 'text-bg-info' : 'text-bg-secondary'
                    "
                    >{{ origin(role.source) }}</span
                  >
                </td>
                <td>
                  <div v-if="role.effective === false" class="small text-warning-emphasis">
                    <span
                      class="badge rounded-pill text-bg-warning"
                      title="Identity type is not eligible"
                      >!</span
                    >
                    Identity type is not eligible
                  </div>
                  <template v-else>
                    <button class="btn btn-link p-0 text-start" @click="drill(role)">
                      {{ role.observed }} of {{ role.total }} ↗
                    </button>
                    <span
                      class="d-block small"
                      :class="
                        role.observed < role.total ? 'text-warning-emphasis' : 'text-body-secondary'
                      "
                      >{{
                        !role.total
                          ? 'No active entitlements in this role'
                          : role.observed === role.total
                            ? '✓ In sync'
                            : `${role.total - role.observed} not observed on an active account`
                      }}</span
                    >
                  </template>
                </td>
                <td>
                  <a
                    v-if="role.requestId"
                    class="small"
                    :href="`#request-insight?id=${encodeURIComponent(role.requestId)}`"
                    >Access request</a
                  >
                  <a
                    v-else-if="role.source === 'assignment-rule'"
                    class="small"
                    :href="`#roles/${role.roleId}`"
                    >Assignment rule</a
                  >
                  <span v-else class="small text-body-secondary">{{
                    role.validUntil
                      ? 'Until ' + new Date(role.validUntil).toLocaleDateString()
                      : 'No expiry'
                  }}</span>
                </td>
              </tr>
            </tbody>
            <tbody v-else>
              <tr v-for="access in data.items as Access[]" :key="access.id">
                <td>
                  <input
                    type="checkbox"
                    class="form-check-input me-2"
                    :aria-label="`Select ${access.name} for removal`"
                    :disabled="!removableAssignments(access).length"
                    :checked="
                      removableAssignments(access).some((id) => removalSelection.includes(id))
                    "
                    @change="toggleRemoval(access, ($event.target as HTMLInputElement).checked)"
                  />
                  <button
                    type="button"
                    class="btn btn-link p-0 text-start fw-semibold"
                    @click="selected = access"
                  >
                    {{ access.name }}</button
                  ><span v-if="access.privileged" class="badge text-bg-warning ms-2"
                    >Privileged</span
                  ><span class="d-block text-body-secondary small">{{ access.application }}</span>
                </td>
                <td>
                  <span
                    class="badge rounded-pill"
                    :class="
                      access.desired
                        ? 'text-bg-primary-subtle text-primary-emphasis'
                        : 'text-bg-light border text-body-secondary'
                    "
                    >{{ access.desired ? 'Yes' : 'No' }}</span
                  >
                  <button
                    v-if="access.desired"
                    type="button"
                    class="btn btn-link p-0 text-start small"
                    @click="selected = access"
                  >
                    {{ access.reasons.length }}
                    {{ access.reasons.length === 1 ? 'reason' : 'reasons' }}
                  </button>
                  <span v-else class="small text-body-secondary">No effective assignment</span>
                </td>
                <td>
                  <span
                    class="badge rounded-pill"
                    :class="
                      access.state === 'observed'
                        ? 'text-bg-success'
                        : access.state === 'unassigned'
                          ? 'text-bg-danger'
                          : 'text-bg-warning'
                    "
                    >{{ states[access.state] }}</span
                  >
                  <span v-if="access.active" class="d-block small text-body-secondary"
                    >{{ access.active }} active account{{ access.active === 1 ? '' : 's' }}</span
                  >
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div
          class="d-flex flex-wrap justify-content-between align-items-center gap-2 p-3 border-top"
        >
          <span class="small"
            >{{ data.total ? offset + 1 : 0 }}–{{ Math.min(offset + 25, data.total) }} of
            {{ data.total }}</span
          >
          <div class="d-flex gap-2">
            <AppButton
              :disabled="offset === 0"
              @click="page(-1)"
              type="submit"
              label="Previous"
            /><AppButton
              :disabled="offset + 25 >= data.total"
              @click="page(1)"
              type="submit"
              label="Next"
            />
          </div>
        </div>
      </template>
    </div>
    <AppDialog
      :open="!!selected"
      :title="selected ? selected.name + ' · ' + selected.application : 'Access details'"
      size="large"
      @close="selected = null"
    >
      <div v-if="selected" class="access-details">
        <div class="detail-summary">
          <div>
            <span class="detail-label">Desired access</span
            ><strong>{{ selected.desired ? 'Yes' : 'No' }}</strong
            ><span class="small text-body-secondary"
              >{{ selected.reasons.length }} assignment reason{{
                selected.reasons.length === 1 ? '' : 's'
              }}</span
            >
          </div>
          <div>
            <span class="detail-label">Observed access</span
            ><strong>{{
              selected.active
                ? 'Present'
                : selected.accounts.length
                  ? 'Inactive account only'
                  : 'Not observed'
            }}</strong
            ><span class="small text-body-secondary">{{ selected.application }}</span>
          </div>
        </div>
        <section class="detail-section" aria-label="Assignment reasons">
          <div class="detail-heading">
            <h3>Why this access is desired</h3>
            <span class="detail-count">{{ selected.reasons.length }}</span>
          </div>
          <p v-if="!selected.reasons.length" class="detail-empty">
            No effective assignment requires this access. Review whether it is needed.
          </p>
          <ul v-else class="detail-list">
            <li v-for="reason in selected.reasons" :key="reason.type + reason.id">
              <div class="detail-row">
                <div>
                  <a v-if="reason.roleId" class="fw-semibold" :href="`#roles/${reason.roleId}`">{{
                    reason.name
                  }}</a
                  ><strong v-else>Direct assignment</strong
                  ><span class="d-block small text-body-secondary">{{
                    origin(reason.source)
                  }}</span>
                </div>
                <span class="small text-body-secondary">{{
                  reason.validUntil
                    ? 'Until ' + new Date(reason.validUntil).toLocaleDateString()
                    : 'No expiry'
                }}</span>
              </div>
              <p v-if="reason.reason" class="small mb-1 mt-2">{{ reason.reason }}</p>
              <span class="small text-body-secondary"
                >From {{ new Date(reason.validFrom).toLocaleString() }}</span
              >
            </li>
          </ul>
          <p v-if="selected.reasons.length" class="detail-note">
            Access remains desired while at least one effective assignment requires it. Removing one
            assignment does not remove access required by another.
          </p>
        </section>
        <section class="detail-section" aria-label="Account evidence">
          <div class="detail-heading">
            <h3>Account evidence</h3>
            <span class="detail-count">{{ selected.accounts.length }}</span>
          </div>
          <p v-if="!selected.accounts.length" class="detail-empty">
            No account membership evidence collected. This does not establish absence when inventory
            is incomplete.
          </p>
          <ul v-else class="detail-list">
            <li v-for="(account, index) in selected.accounts" :key="index">
              <div class="detail-row">
                <strong>{{ account.username }}</strong
                ><span
                  class="badge rounded-pill"
                  :class="account.status === 'active' ? 'text-bg-success' : 'text-bg-secondary'"
                  >{{ account.status }}</span
                >
              </div>
              <span class="small text-body-secondary"
                >{{ account.source }} ·
                {{
                  account.observedAt
                    ? new Date(account.observedAt).toLocaleString()
                    : 'Observation time unknown'
                }}</span
              >
            </li>
          </ul>
          <p class="detail-note">
            Collected evidence may differ from the live application. Present means observed on at
            least one active linked account.
          </p>
        </section>
        <section class="detail-section" aria-label="Application provisioning">
          <div class="detail-heading"><h3>Latest application provisioning</h3></div>
          <dl v-if="selected.provisioning" class="provisioning-facts">
            <div>
              <dt>Status</dt>
              <dd>{{ selected.provisioning.status }}</dd>
            </div>
            <div>
              <dt>Action</dt>
              <dd>{{ selected.provisioning.action }}</dd>
            </div>
            <div>
              <dt>Fulfillment</dt>
              <dd>{{ selected.provisioning.fulfillment.replaceAll('_', ' ') }}</dd>
            </div>
            <div>
              <dt>Started</dt>
              <dd>{{ new Date(selected.provisioning.createdAt).toLocaleString() }}</dd>
            </div>
          </dl>
          <p v-else class="detail-empty">No provisioning action recorded.</p>
          <p
            v-if="selected.provisioning?.error"
            class="alert alert-danger small mt-2 mb-0"
            role="alert"
          >
            {{ selected.provisioning.error }}
          </p>
          <p class="detail-note">
            Application-level history. Successful provisioning alone does not prove observed
            entitlement access.
          </p>
        </section>
      </div>
      <template #footer><AppButton label="Done" @click="selected = null" /></template>
    </AppDialog>
  </section>
</template>
<style scoped>
.access-details {
  display: grid;
  gap: 1.5rem;
}
.detail-summary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border: 1px solid var(--bs-border-color);
  border-radius: 0.5rem;
  background: var(--bs-tertiary-bg);
}
.detail-summary > div {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 1rem;
  min-width: 0;
  overflow-wrap: anywhere;
}
.detail-summary > div + div {
  border-left: 1px solid var(--bs-border-color);
}
.detail-label {
  font-size: 0.8rem;
  color: var(--bs-secondary-color);
}
.detail-heading {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
}
.detail-heading h3 {
  font-size: 0.95rem;
  font-weight: 600;
  margin: 0;
}
.detail-count {
  font-size: 0.75rem;
  background: var(--bs-tertiary-bg);
  border-radius: 1rem;
  padding: 0.1rem 0.5rem;
  color: var(--bs-secondary-color);
}
.detail-list {
  list-style: none;
  padding: 0;
  margin: 0;
  border: 1px solid var(--bs-border-color);
  border-radius: 0.5rem;
}
.detail-list li {
  padding: 0.85rem 1rem;
  overflow-wrap: anywhere;
}
.detail-list li + li {
  border-top: 1px solid var(--bs-border-color);
}
.detail-row {
  display: flex;
  justify-content: space-between;
  align-items: start;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.detail-note {
  font-size: 0.8rem;
  color: var(--bs-secondary-color);
  margin: 0.65rem 0 0;
}
.detail-empty {
  background: var(--bs-tertiary-bg);
  padding: 0.85rem 1rem;
  border-radius: 0.5rem;
  font-size: 0.875rem;
  color: var(--bs-secondary-color);
  margin: 0;
}
.provisioning-facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem 1rem;
  margin: 0;
}
.provisioning-facts dt {
  font-size: 0.8rem;
  font-weight: 400;
  color: var(--bs-secondary-color);
}
.provisioning-facts dd {
  font-size: 0.875rem;
  margin: 0.15rem 0 0;
  overflow-wrap: anywhere;
}
@media (max-width: 480px) {
  .detail-summary,
  .provisioning-facts {
    grid-template-columns: 1fr;
  }
  .detail-summary > div + div {
    border-left: 0;
    border-top: 1px solid var(--bs-border-color);
  }
}

.access-card {
  overflow: hidden;
}
.access-tabs {
  display: inline-flex;
  max-width: 100%;
  gap: 0.375rem;
  padding: 0.375rem;
  background: var(--bs-body-bg);
  border: 1px solid var(--bs-border-color);
  border-radius: 0.75rem;
  box-shadow: 0 1px 3px rgb(0 0 0 / 5%);
}
.access-tabs .nav-link {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.625rem;
  min-height: 3rem;
  padding: 0.75rem 1.5rem;
  border: 0;
  border-radius: 0.5rem;
  color: var(--bs-body-color);
  font-size: 1rem;
  font-weight: 600;
}
.access-tabs .nav-link:hover {
  background: var(--bs-tertiary-bg);
}
.access-tabs .nav-link.active {
  color: #fff;
  background: var(--bs-primary);
}
.access-tabs .nav-link:focus-visible {
  outline: 3px solid var(--bs-primary);
  outline-offset: 2px;
}
.access-tab-count {
  padding: 0.1rem 0.5rem;
  border-radius: 1rem;
  font-size: 0.8rem;
  background: var(--bs-tertiary-bg);
  color: var(--bs-secondary-color);
}
.access-tabs .active .access-tab-count {
  color: #fff;
  background: rgb(255 255 255 / 20%);
}
@media (max-width: 480px) {
  .access-tabs {
    display: flex;
  }
  .access-tabs .nav-link {
    flex: 1;
    padding-inline: 0.75rem;
  }
}
.access-table {
  table-layout: fixed;
  width: 100%;
  min-width: 42rem;
}
.access-table thead th {
  background: var(--bs-tertiary-bg);
  color: var(--bs-secondary-color);
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.025em;
  text-transform: uppercase;
}
.access-table tbody tr:hover {
  background: var(--bs-tertiary-bg);
}
.access-table th:nth-child(1) {
  width: 34%;
}
.access-table th:nth-child(2) {
  width: 15%;
}
.access-table td,
.access-table th {
  padding: 0.7rem 0.85rem;
}
th {
  overflow-wrap: anywhere;
}
.badge {
  white-space: normal;
  text-align: left;
  max-width: 100%;
}
td {
  overflow-wrap: anywhere;
}
</style>
