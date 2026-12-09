<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import { usePagedQuery } from '../../../shared/composables/use-paged-query';
import { useMutation } from '../../../shared/composables/use-mutation';
import type { ApiRequest } from '../../../shared/api/api-client';

import { onMounted, onScopeDispose, ref } from 'vue';
import IdentityListSelector from '../../../shared/components/IdentityListSelector.vue';
import ReportDirectory from '../../../shared/components/ReportDirectory.vue';
import DirectoryPager from '../../../shared/components/DirectoryPager.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
type Identity = { id: string; displayName: string; email?: string | null; status?: string };
type Workgroup = {
  id: string;
  name: string;
  description: string | null;
  version: number;
  memberCount: number;
};
const props = defineProps<{
  request: ApiRequest;
}>();
const additions = ref<Identity[]>([]),
  removals = ref<Identity[]>([]),
  memberSearch = ref('');
const selected = ref<Workgroup | null>(null),
  form = ref({ name: '', description: '' });
const notice = ref(''),
  editing = ref(location.hash.split('?')[0].startsWith('#workgroups/'));
const busy = ref(false),
  error = ref('');
function workgroupHash(id = '') {
  const query = location.hash.split('?')[1];
  return `#workgroups${id ? '/' + encodeURIComponent(id) : ''}${query ? '?' + query : ''}`;
}
function open(id = '') {
  location.hash = workgroupHash(id || 'new');
}
const memberQuery = usePagedQuery<Identity>({
  limit: 50,
  errorMessage: 'Unable to load members',
  fetch: (offset) =>
    props.request(
      `workgroups/${selected.value!.id}/members?${new URLSearchParams({ search: memberSearch.value.trim(), offset: String(offset) })}`,
    ),
});
const {
  items: members,
  total: memberTotal,
  offset: memberOffset,
  busy: membersBusy,
  error: memberError,
} = memberQuery;
const loadMembers = async (offset = 0) => {
  if (selected.value) await memberQuery.load(offset);
};
const mutation = useMutation('Unable to save workgroup', error);
const { busy: saving } = mutation;
let editRevision = 0;
async function edit(id?: string) {
  const revision = ++editRevision;
  busy.value = false;
  memberQuery.cancel();
  selected.value = id ? { id, name: '', description: null, version: 0, memberCount: 0 } : null;
  form.value = { name: '', description: '' };
  additions.value = [];
  removals.value = [];
  members.value = [];
  memberTotal.value = 0;
  memberOffset.value = 0;
  memberSearch.value = '';
  memberError.value = '';
  editing.value = true;
  error.value = '';
  notice.value = '';
  if (id) {
    busy.value = true;
    try {
      const current = await props.request<Workgroup>(`workgroups/${id}`);
      if (revision !== editRevision || !editing.value || selected.value?.id !== id) return;
      selected.value = current;
      form.value = { name: current.name, description: current.description ?? '' };
      await loadMembers();
    } catch (e) {
      if (revision === editRevision)
        error.value = e instanceof Error ? e.message : 'Unable to load workgroup';
    } finally {
      if (revision === editRevision) busy.value = false;
    }
  }
}
function cancel() {
  editRevision++;
  editing.value = false;
  memberQuery.cancel();
  notice.value = '';
  location.hash = workgroupHash();
}
function toggleRemoval(member: Identity) {
  if (removals.value.some((item) => item.id === member.id))
    removals.value = removals.value.filter((item) => item.id !== member.id);
  else if (removals.value.length < 1000) removals.value = [...removals.value, member];
}
async function save() {
  if (saving.value || busy.value) return;
  notice.value = '';
  await mutation.run(async () => {
    const saved = await props.request<Workgroup>(
      `workgroups${selected.value ? '/' + selected.value.id : ''}`,
      {
        ...form.value,
        addIdentityIds: additions.value.map((member) => member.id),
        removeIdentityIds: removals.value.map((member) => member.id),
        version: selected.value?.version,
      },
      selected.value ? 'PUT' : 'POST',
    );
    selected.value = saved;
    additions.value = [];
    removals.value = [];
    await loadMembers();
    history.replaceState(null, '', workgroupHash(saved.id));
    notice.value = 'Workgroup saved.';
  });
}
function route() {
  const path = location.hash.split('?')[0];
  if (path.startsWith('#workgroups/')) {
    const id = decodeURIComponent(path.slice('#workgroups/'.length));
    void edit(id === 'new' ? undefined : id);
  } else {
    editRevision++;
    memberQuery.cancel();
    editing.value = false;
    selected.value = null;
    error.value = '';
    notice.value = '';
  }
}
onMounted(() => {
  route();
  window.addEventListener('hashchange', route);
});
onScopeDispose(() => {
  editRevision++;
  editing.value = false;
  window.removeEventListener('hashchange', route);
});
</script>
<template>
  <section
    :class="editing ? 'container-fluid px-3 px-lg-4 py-4 workgroups-page' : 'workgroups-page'"
  >
    <template v-if="editing">
      <WorkspaceHeading>Workgroups</WorkspaceHeading>
      <p class="text-body-secondary mb-4">
        Create groups of identities to share ownership of applications, entitlements, and roles.
      </p>
    </template>
    <p v-if="error" class="alert alert-danger" role="alert">
      {{ error }}
      <AppButton
        v-if="editing && selected && !busy"
        @click="edit(selected.id)"
        class="btn-sm"
        label="Reload workgroup"
      />
    </p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <template v-if="!editing">
      <ReportDirectory :request="request" dataset="workgroups">
        <template #actions
          ><AppButton @click="open()" type="submit" variant="primary" label="＋ Create workgroup"
        /></template>
      </ReportDirectory>
    </template>
    <template v-else>
      <AppButton
        :disabled="saving || busy"
        @click="cancel"
        type="submit"
        label="← All workgroups"
      />
      <h2 class="my-4 fs-4">{{ selected ? `Manage ${selected.name}` : 'Create a workgroup' }}</h2>
      <p v-if="busy" role="status">Loading workgroup…</p>
      <form v-else class="card p-3 p-md-4 gap-4" @submit.prevent="save">
        <fieldset class="border-0 p-0 d-grid gap-3" :disabled="saving || !!error">
          <FormField
            label="Name"
            label-class=""
            class="form-control mt-1"
            v-model="form.name"
            required
            maxlength="120"
          />
          <label
            >Description <span class="form-text">Optional</span
            ><textarea
              class="form-control mt-1"
              v-model="form.description"
              maxlength="2000"
              rows="3"
            ></textarea>
          </label>
        </fieldset>
        <fieldset class="border rounded p-3" :disabled="saving || !!error">
          <legend class="float-none w-auto px-1 fs-5">
            Members
            <span class="badge rounded-pill text-bg-secondary ms-2">{{
              (selected?.memberCount ?? 0).toLocaleString()
            }}</span>
          </legend>
          <p class="small text-body-secondary">
            Membership changes take effect when you save. A workgroup can have no members.
          </p>
          <IdentityListSelector
            v-model="additions"
            :request="request"
            label="Add a member"
            title="Choose a workgroup member"
            :options-path="selected ? `workgroups/${selected.id}/candidates` : undefined"
            :disabled="saving || !!error"
            :max="1000"
          />
          <template v-if="selected">
            <h3 class="fs-6 mt-4">Current members</h3>
            <div class="d-flex flex-wrap align-items-end gap-2 mb-3">
              <div>
                <label class="form-label" for="member-search">Search members</label
                ><input
                  id="member-search"
                  v-model="memberSearch"
                  class="form-control"
                  type="search"
                  maxlength="200"
                  placeholder="Name or email"
                  @keydown.enter.prevent="loadMembers()"
                />
              </div>
              <AppButton :disabled="membersBusy" @click="loadMembers()" label="Search members" />
            </div>
            <p v-if="memberError" class="alert alert-danger" role="alert">
              {{ memberError }}
              <AppButton @click="loadMembers(memberOffset)" class="btn-sm" label="Retry" />
            </p>
            <div class="border rounded" :aria-busy="membersBusy">
              <p v-if="membersBusy" class="p-3 mb-0" role="status">Loading members…</p>
              <p v-else-if="!members.length" class="p-3 mb-0 text-body-secondary">
                {{ memberSearch ? 'No matching members.' : 'No current members.' }}
              </p>
              <ul v-else class="list-group list-group-flush">
                <li
                  v-for="member in members"
                  :key="member.id"
                  class="list-group-item d-flex align-items-center justify-content-between gap-3"
                >
                  <div class="text-break">
                    <strong>{{ member.displayName }}</strong>
                    <div class="small text-body-secondary">
                      {{ member.email || 'No email address' }}
                    </div>
                    <span
                      v-if="removals.some((item) => item.id === member.id)"
                      class="badge text-bg-warning"
                      >Pending removal</span
                    ><StatusBadge
                      v-else-if="member.status && member.status !== 'active'"
                      :status="member.status"
                    />
                  </div>
                  <button
                    type="button"
                    class="btn btn-sm flex-shrink-0"
                    :class="
                      removals.some((item) => item.id === member.id)
                        ? 'btn-outline-secondary'
                        : 'btn-outline-danger'
                    "
                    :aria-label="`${removals.some((item) => item.id === member.id) ? 'Keep' : 'Remove'} ${member.displayName}`"
                    :disabled="
                      removals.length >= 1000 && !removals.some((item) => item.id === member.id)
                    "
                    @click="toggleRemoval(member)"
                  >
                    {{ removals.some((item) => item.id === member.id) ? 'Undo' : 'Remove' }}
                  </button>
                </li>
              </ul>
              <DirectoryPager
                :total="memberTotal"
                :offset="memberOffset"
                :count="members.length"
                :disabled="membersBusy || !!memberError"
                label="Member pages"
                @page="loadMembers"
              />
            </div>
          </template>
          <details v-if="removals.length" class="mt-3">
            <summary>{{ removals.length }} pending removals</summary>
            <ul class="list-group list-group-flush">
              <li
                v-for="member in removals"
                :key="member.id"
                class="list-group-item d-flex align-items-center justify-content-between gap-3"
              >
                <span class="text-break">{{ member.displayName }}</span
                ><AppButton
                  :aria-label="`Undo removal of ${member.displayName}`"
                  @click="toggleRemoval(member)"
                  class="btn-sm"
                  label="Undo"
                />
              </li>
            </ul>
          </details>
          <p v-if="removals.length >= 1000" class="form-text">
            Save these changes before removing more members.
          </p>
        </fieldset>
        <div class="d-flex align-items-center justify-content-end flex-wrap gap-2 border-top pt-3">
          <span class="me-auto small text-body-secondary" role="status">{{
            saving
              ? 'Saving…'
              : `${additions.length} additions · ${removals.length} removals pending`
          }}</span
          ><AppButton :disabled="saving" @click="cancel" label="Cancel" /><AppButton
            :disabled="saving || !!error"
            type="submit"
            variant="primary"
            :label="selected ? 'Save changes' : 'Create workgroup'"
          />
        </div>
      </form>
    </template>
  </section>
</template>
