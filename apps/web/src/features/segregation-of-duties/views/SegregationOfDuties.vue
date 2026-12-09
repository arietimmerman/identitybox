<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import { useMutation } from '../../../shared/composables/use-mutation';
import type { ApiRequest } from '../../../shared/api/api-client';

import AppDialog from '../../../shared/components/AppDialog.vue';
import { computed, nextTick, onMounted, ref, useId } from 'vue';
const props = defineProps<{
  request: ApiRequest;
}>();
type Target = {
  targetType: 'role' | 'authorization';
  targetId: string;
  name: string;
  application?: string | null;
  side?: 'left' | 'right';
};
type Policy = {
  id: string;
  name: string;
  description: string;
  active: boolean;
  version: number;
  targets: Target[];
};
const id = useId();
const targetSearchInput = ref<HTMLInputElement>();
const tab = ref('policies'),
  policies = ref<Policy[]>([]),
  search = ref(''),
  page = ref(0),
  hasMore = ref(false);
const error = ref(''),
  notice = ref('');
const { busy, run: perform } = useMutation('Operation failed', error, notice);
const editing = ref(false),
  form = ref({
    id: '',
    name: '',
    description: '',
    active: true,
    version: undefined as number | undefined,
    left: [] as Target[],
    right: [] as Target[],
  });
const picker = ref<'left' | 'right' | null>(null),
  targetType = ref('authorization'),
  targetSearch = ref(''),
  application = ref(''),
  targets = ref<any[]>([]),
  targetCursors = ref(['']),
  nextCursor = ref<string | null>(null);
const appliedTargetFilter = ref('');
const targetFiltersChanged = computed(
  () =>
    appliedTargetFilter.value !==
    JSON.stringify([targetType.value, targetSearch.value, application.value]),
);
const findings = ref<any[]>([]),
  scan = ref<any>(null),
  findingsPage = ref(0),
  findingsMore = ref(false);

async function load() {
  const data = await props.request<{ items: Policy[]; hasMore: boolean }>(
    `segregation-of-duties/policies?${new URLSearchParams({ search: search.value, page: String(page.value) })}`,
  );
  policies.value = data.items;
  hasMore.value = data.hasMore;
}
function edit(policy?: Policy) {
  form.value = policy
    ? {
        ...policy,
        left: policy.targets.filter((t) => t.side === 'left'),
        right: policy.targets.filter((t) => t.side === 'right'),
      }
    : { id: '', name: '', description: '', active: true, version: undefined, left: [], right: [] };
  editing.value = true;
  picker.value = null;
}
async function save() {
  await perform(async () => {
    const f = form.value;
    await props.request(`segregation-of-duties/policies${f.id ? '/' + f.id : ''}`, {
      name: f.name,
      description: f.description,
      active: f.active,
      version: f.version,
      left: f.left.map(({ targetType, targetId }) => ({ targetType, targetId })),
      right: f.right.map(({ targetType, targetId }) => ({ targetType, targetId })),
    });
    editing.value = false;
    await load();
    notice.value =
      'Policy saved. Active policies apply to requests immediately. Run an evaluation in Tasks to update findings.';
  });
}
async function findTargets(reset = true) {
  if (reset) targetCursors.value = [''];
  const data = await props.request<{ items: any[]; nextCursor: string | null }>(
    `access-request-admin/bindings?${new URLSearchParams({ type: targetType.value, search: targetSearch.value, application: application.value, cursor: targetCursors.value.at(-1) ?? '' })}`,
  );
  appliedTargetFilter.value = JSON.stringify([
    targetType.value,
    targetSearch.value,
    application.value,
  ]);
  targets.value = data.items;
  nextCursor.value = data.nextCursor;
}
async function openPicker(side: 'left' | 'right') {
  picker.value = side;
  targetSearch.value = '';
  application.value = '';
  await perform(() => findTargets());
  await nextTick();
  targetSearchInput.value?.focus();
}
async function closeEditorOrPicker() {
  if (!picker.value) {
    editing.value = false;
    return;
  }
  const side = picker.value;
  picker.value = null;
  await nextTick();
  document.getElementById(`${id}-${side}-add`)?.focus();
}
function add(target: any) {
  if (!picker.value) return;
  form.value[picker.value].push({
    targetType: target.targetType,
    targetId: target.id,
    name: target.name,
    application: target.application,
  });
}
function chosen(id: string) {
  return [...form.value.left, ...form.value.right].some((t) => t.targetId === id);
}
async function loadFindings() {
  const data = await props.request<any>(
    `segregation-of-duties/findings?page=${findingsPage.value}`,
  );
  scan.value = data.scan;
  findings.value = data.items;
  findingsMore.value = data.hasMore;
}
async function switchTab(value: string) {
  tab.value = value;
  await perform(value === 'policies' ? load : loadFindings);
}
onMounted(() => perform(load));
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4 duties-page">
    <WorkspaceHeading>Segregation of duties</WorkspaceHeading>
    <p class="text-body-secondary mb-4">
      Prevent conflicting responsibilities. Each policy defines two groups of access that one person
      must not hold together.
    </p>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <nav class="nav nav-tabs mb-3" aria-label="Segregation of duties">
      <button
        class="nav-link"
        :aria-pressed="tab === 'policies'"
        :class="{ active: tab === 'policies' }"
        :disabled="busy"
        @click="switchTab('policies')"
      >
        Policies</button
      ><button
        class="nav-link"
        :aria-pressed="tab === 'findings'"
        :class="{ active: tab === 'findings' }"
        :disabled="busy"
        @click="switchTab('findings')"
      >
        Findings
      </button>
    </nav>
    <template v-if="tab === 'policies'">
      <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 my-3">
        <form
          class="d-flex flex-wrap flex-grow-1 gap-2"
          @submit.prevent="
            page = 0;
            perform(load);
          "
        >
          <input
            class="form-control w-auto flex-grow-1"
            v-model="search"
            aria-label="Search policies"
            placeholder="Search policies"
            maxlength="120"
          /><AppButton :disabled="busy" type="submit" label="Search" />
        </form>
        <AppButton
          :disabled="busy"
          @click="edit()"
          type="submit"
          variant="primary"
          label="Create policy"
        />
      </div>
      <section class="card">
        <div v-if="!policies.length" class="text-center text-body-secondary p-4 p-md-5">
          No matching policies. Start with a conflict such as creating suppliers and approving
          payments.
        </div>
        <div
          v-for="policy in policies"
          :key="policy.id"
          class="d-flex flex-wrap align-items-center justify-content-between gap-3 border-bottom p-3 text-break"
        >
          <div>
            <strong>{{ policy.name }}</strong>
            <p>{{ policy.description }}</p>
            <small class="d-block text-body-secondary mt-1"
              >{{ policy.active ? 'Active · blocks conflicting access requests' : 'Inactive' }} ·
              {{ policy.targets.filter((t) => t.side === 'left').length }} items conflict with
              {{ policy.targets.filter((t) => t.side === 'right').length }} items</small
            >
          </div>
          <AppButton :disabled="busy" @click="edit(policy)" type="submit" label="Configure" />
        </div>
      </section>
      <div class="d-flex flex-wrap align-items-center justify-content-end gap-3 mt-3">
        <AppButton
          :disabled="busy || page === 0"
          @click="
            page--;
            perform(load);
          "
          type="submit"
          label="Previous"
        /><span>Page {{ page + 1 }}</span
        ><AppButton
          :disabled="busy || !hasMore"
          @click="
            page++;
            perform(load);
          "
          type="submit"
          label="Next"
        />
      </div>
    </template>
    <section v-else class="card p-3 p-md-4">
      <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 my-3">
        <div>
          <h2 class="fs-5 mb-3">Evaluation findings</h2>
          <p>
            Run or schedule an evaluation from <a href="#tasks">Tasks</a>. Results reflect access
            when each batch was evaluated.
          </p>
        </div>
        <AppButton :disabled="busy" @click="perform(loadFindings)" type="submit" label="Refresh" />
      </div>
      <p v-if="scan">
        Latest evaluation: {{ scan.status }} · {{ scan.processed_count }} identities checked ·
        {{ scan.violation_count }} conflicts · {{ new Date(scan.created_at).toLocaleString() }}
      </p>
      <p v-else>No evaluations yet.</p>
      <p v-if="scan?.last_error" class="alert alert-danger" role="alert">{{ scan.last_error }}</p>
      <p class="form-text my-3">
        Checks include valid intended assignments, nested roles and observed entitlements on linked
        accounts, including disabled accounts. Request checks also include pending grants. Evidence
        labels keep these sources distinct.
      </p>
      <div
        v-for="finding in findings"
        :key="finding.id"
        class="d-flex flex-wrap align-items-center justify-content-between gap-3 border-bottom p-3 text-break"
      >
        <div>
          <strong>{{ finding.display_name }} · {{ finding.policy_name }}</strong>
          <div class="row g-3">
            <div v-for="side in ['left', 'right']" :key="side" class="col-md-6">
              <strong>{{ side === 'left' ? 'Group A' : 'Group B' }}</strong>
              <p
                v-for="(entry, index) in finding.evidence.filter((e: any) => e.side === side)"
                :key="index"
              >
                {{ entry.name }}<span v-if="entry.application"> · {{ entry.application }}</span>
                <small class="d-block text-body-secondary mt-1">({{ entry.basis }})</small>
              </p>
            </div>
          </div>
        </div>
      </div>
      <p v-if="scan && !findings.length">No conflicts on this page.</p>
      <div class="d-flex flex-wrap align-items-center justify-content-end gap-3 mt-3">
        <AppButton
          :disabled="busy || findingsPage === 0"
          @click="
            findingsPage--;
            perform(loadFindings);
          "
          type="submit"
          label="Previous"
        /><span>Page {{ findingsPage + 1 }}</span
        ><AppButton
          :disabled="busy || !findingsMore"
          @click="
            findingsPage++;
            perform(loadFindings);
          "
          type="submit"
          label="Next"
        />
      </div>
    </section>
    <AppDialog
      v-if="editing"
      :open="true"
      :title="
        picker
          ? `Add access to ${picker === 'left' ? 'Group A' : 'Group B'}`
          : form.id
            ? 'Configure policy'
            : 'Create policy'
      "
      size="large"
      :busy="busy"
      @close="closeEditorOrPicker"
    >
      <template v-if="!picker"
        ><form @submit.prevent="save">
          <fieldset class="border-0 p-0" :disabled="busy">
            <FormField
              label="Policy name"
              v-model="form.name"
              placeholder="For example: Supplier creation and payment approval"
              maxlength="120"
              required
            /><FormField
              label="Description"
              as="textarea"
              v-model="form.description"
              maxlength="2000"
              rows="2"
              placeholder="Explain why these responsibilities conflict"
            />
            <div class="row g-3">
              <div v-for="side in ['left', 'right'] as const" :key="side" class="col-md-6">
                <section class="border rounded p-3 h-100">
                  <h3 class="fs-5">{{ side === 'left' ? 'Group A' : 'Group B' }}</h3>
                  <p>Any one of these items</p>
                  <div
                    v-for="(target, index) in form[side]"
                    :key="target.targetId"
                    class="d-flex align-items-center justify-content-between gap-3 border-bottom py-3"
                  >
                    <span
                      >{{ target.name }}
                      <small class="d-block text-body-secondary mt-1">{{
                        target.application ||
                        (target.targetType === 'role' ? 'Role' : 'Entitlement')
                      }}</small></span
                    ><AppButton
                      :aria-label="`Remove ${target.name}`"
                      @click="form[side].splice(index, 1)"
                      label="×"
                    />
                  </div>
                  <AppButton
                    :disabled="form[side].length >= 100"
                    :id="`${id}-${side}-add`"
                    @click="openPicker(side)"
                    label="Add roles or entitlements"
                  />
                </section>
              </div>
            </div>
            <p class="form-text my-3">
              A person holding any item from Group A and any item from Group B violates this policy.
              Nested role access is included. Conflicting grant requests are blocked at submission
              and checked again before access is granted.
            </p>
            <label class="d-flex align-items-center gap-2 my-3"
              ><input class="form-check-input" type="checkbox" v-model="form.active" /> Policy
              active</label
            >
            <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
            <div class="d-flex flex-wrap align-items-center gap-2 mt-3">
              <AppButton
                :disabled="!form.left.length || !form.right.length || !form.name.trim()"
                type="submit"
                variant="primary"
                label="Save policy"
              /><AppButton @click="editing = false" label="Cancel" />
            </div>
          </fieldset>
        </form>
      </template>
      <template v-else>
        <form
          class="d-flex flex-wrap align-items-end gap-3"
          @submit.prevent="perform(() => findTargets())"
        >
          <FormField
            label="Access type"
            label-class="form-label d-block mb-0"
            as="select"
            v-model="targetType"
            ><option value="authorization">Entitlements</option>
            <option value="role">Roles</option></FormField
          ><label class="form-label d-block mb-0"
            >Name starts with<input
              class="form-control"
              v-model="targetSearch"
              ref="targetSearchInput"
              maxlength="200" /></label
          ><label class="form-label d-block mb-0" v-if="targetType === 'authorization'"
            >Application starts with<input
              class="form-control"
              v-model="application"
              maxlength="200" /></label
          ><AppButton :disabled="busy" type="submit" variant="primary" label="Search" />
        </form>
        <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
        <p v-if="!targets.length">No matching access items.</p>
        <div
          v-for="target in targets"
          :key="target.id"
          class="d-flex align-items-center justify-content-between gap-3 border-bottom py-3"
        >
          <div>
            <strong>{{ target.name }}</strong
            ><small class="d-block text-body-secondary mt-1">{{
              target.application || (target.targetType === 'role' ? 'Role' : 'Entitlement')
            }}</small>
          </div>
          <AppButton
            :disabled="
              busy || targetFiltersChanged || chosen(target.id) || form[picker].length >= 100
            "
            @click="add(target)"
            type="submit"
            :label="chosen(target.id) ? 'Selected' : 'Add'"
          />
        </div>
        <div class="d-flex flex-wrap align-items-center justify-content-end gap-3 mt-3">
          <AppButton
            :disabled="busy || targetFiltersChanged || targetCursors.length === 1"
            @click="
              targetCursors.pop();
              perform(() => findTargets(false));
            "
            type="submit"
            label="Previous"
          /><AppButton
            :disabled="busy || targetFiltersChanged || !nextCursor"
            @click="
              targetCursors.push(nextCursor!);
              perform(() => findTargets(false));
            "
            type="submit"
            label="Next"
          /><AppButton
            :disabled="busy"
            @click="closeEditorOrPicker"
            type="submit"
            variant="primary"
            label="Done"
          />
        </div>
      </template>
    </AppDialog>
  </section>
</template>
