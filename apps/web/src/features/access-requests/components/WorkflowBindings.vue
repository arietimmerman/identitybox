<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { computed, ref, watch } from 'vue';
import type { Workflow } from '../workflow';

const props = defineProps<{
  targetType: 'role' | 'authorization';
  targetId: string;
  request: ApiRequest;
}>();
type Action = 'grant' | 'remove';
type BindingPage = { items: { id: string; workflowId: string | null }[] };
const actions: { value: Action; label: string }[] = [
  { value: 'grant', label: 'Grant access' },
  { value: 'remove', label: 'Remove access' },
];
const workflows = ref<Workflow[]>([]);
const selected = ref<Record<Action, string>>({ grant: '', remove: '' });
const saved = ref<Record<Action, string>>({ grant: '', remove: '' });
const ready = ref(false);
const loading = ref(false),
  saving = ref(false),
  error = ref(''),
  notice = ref('');
const busy = computed(() => loading.value || saving.value);
let sequence = 0;
async function load() {
  const current = ++sequence;
  loading.value = true;
  ready.value = false;
  error.value = '';
  notice.value = '';
  try {
    const query = new URLSearchParams({ type: props.targetType, targetId: props.targetId });
    const [options, grant, remove] = await Promise.all([
      props.request<Workflow[]>('access-request-admin/workflows'),
      props.request<BindingPage>(`access-request-admin/bindings?${query}&action=grant`),
      props.request<BindingPage>(`access-request-admin/bindings?${query}&action=remove`),
    ]);
    if (current !== sequence) return;
    if (!grant.items.length || !remove.items.length) throw new Error('Access target not found.');
    workflows.value = options;
    selected.value = {
      grant: grant.items[0].workflowId ?? '',
      remove: remove.items[0].workflowId ?? '',
    };
    saved.value = { ...selected.value };
    ready.value = true;
  } catch (e) {
    if (current === sequence)
      error.value = e instanceof Error ? e.message : 'Unable to load workflows.';
  } finally {
    if (current === sequence) loading.value = false;
  }
}
async function save(action: Action) {
  const current = sequence;
  const workflowId = selected.value[action];
  saving.value = true;
  error.value = '';
  notice.value = '';
  try {
    await props.request(
      'access-request-admin/bindings',
      {
        action,
        bindings: [
          {
            targetType: props.targetType,
            targetId: props.targetId,
            workflowId: workflowId || null,
          },
        ],
      },
      'POST',
    );
    if (current !== sequence) return;
    saved.value[action] = workflowId;
    notice.value = `${action === 'grant' ? 'Grant' : 'Removal'} workflow saved.`;
  } catch (e) {
    if (current === sequence)
      error.value = e instanceof Error ? e.message : 'Unable to save workflow.';
  } finally {
    if (current === sequence) saving.value = false;
  }
}
watch(
  () => [props.targetType, props.targetId],
  () => {
    saving.value = false;
    void load();
  },
  { immediate: true },
);
</script>

<template>
  <section class="card p-3 p-md-4" :aria-busy="busy">
    <h2 class="fs-5 mb-3">Approval workflows</h2>
    <p class="text-body-secondary">
      Choose separate workflows for requesting and removing this access. An active grant workflow
      makes active access available in the request catalog.
    </p>
    <p v-if="loading" role="status">Loading workflows…</p>
    <template v-else>
      <p v-if="error" class="alert alert-danger" role="alert">
        {{ error }}
        <AppButton :disabled="busy" @click="load" label="Reload workflows" />
      </p>
      <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
      <div
        v-for="action in actions"
        :key="action.value"
        class="d-flex flex-wrap align-items-end gap-3 mb-3"
      >
        <label class="form-label flex-grow-1 mb-0"
          >{{ action.label }}
          <select
            v-model="selected[action.value]"
            class="form-select mt-2"
            :disabled="busy || !ready"
          >
            <option value="">Not requestable</option>
            <option
              v-for="workflow in workflows"
              :key="workflow.id"
              :value="workflow.id"
              :disabled="!workflow.active"
            >
              {{ workflow.name }}{{ workflow.active ? '' : ' (inactive)' }}
            </option>
          </select>
        </label>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="busy || !ready || selected[action.value] === saved[action.value]"
          @click="save(action.value)"
        >
          Save {{ action.value === 'grant' ? 'grant' : 'removal' }} workflow
        </button>
      </div>
      <p class="form-text mb-0">
        Changes apply to new requests.
        <a href="#access-request-admin">Manage approval workflows</a>.
      </p>
    </template>
  </section>
</template>
