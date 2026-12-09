<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue';
import AppDialog from '../../../shared/components/AppDialog.vue';
import type { ApiRequest } from '../../../shared/api/api-client';
const props = defineProps<{ request: ApiRequest; open: boolean; embedded?: boolean }>();
const emit = defineEmits<{ close: []; busy: [value: boolean] }>();
type Deployment = {
  state: string;
  release: string;
  line: string | null;
  lineOrdinal?: number;
  targetLine: string | null;
  brand: string;
  error?: string;
};
type ReleaseLine = { id: string; label: string; release: string; ordinal: number };
const status = ref<{
  available: boolean;
  pinned: boolean;
  currentLine: string | null;
  release: string | null;
  line: string | null;
  lines: ReleaseLine[];
  deployment: Deployment | null;
}>();
const tenant = ref<{ name: string; mode: string }>();
const confirmation = ref(''),
  busy = ref(false),
  error = ref('');
watch(busy, (value) => emit('busy', value));
let key = crypto.randomUUID();
const selectedLine = ref('');
const choices = computed(() => {
  if (!status.value?.pinned) return status.value?.lines ?? [];
  const current =
    status.value?.deployment?.lineOrdinal ??
    status.value?.lines.find((l) => l.id === status.value?.line)?.ordinal;
  return (status.value?.lines ?? []).filter(
    (l) =>
      l.id !== status.value?.line &&
      (!status.value?.line || (current !== undefined && l.ordinal > current)),
  );
});
const canRequest = computed(
  () =>
    status.value?.available &&
    (!status.value.deployment || status.value.deployment.state === 'local') &&
    choices.value.length > 0,
);
let timer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;
async function load() {
  const current = ++generation;
  try {
    const [next, info] = await Promise.all([
      props.request<NonNullable<typeof status.value>>('tenant/hosting'),
      props.request<NonNullable<typeof tenant.value>>('tenant'),
    ]);
    if (current !== generation || !props.open) return;
    status.value = next;
    tenant.value = info;
    if (!choices.value.some((l) => l.id === selectedLine.value))
      selectedLine.value = choices.value[0]?.id ?? '';
    error.value = '';
  } catch (e) {
    if (current === generation && props.open) error.value = (e as Error).message;
  }
  if (
    current === generation &&
    props.open &&
    (status.value?.deployment?.state === 'queued' || error.value)
  )
    timer = setTimeout(() => void load(), 5000);
}
async function split() {
  busy.value = true;
  error.value = '';
  try {
    await props.request('tenant/hosting', {
      line: selectedLine.value,
      name: confirmation.value,
      idempotencyKey: key,
    });
    key = crypto.randomUUID();
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
watch(
  () => props.open,
  (value) => {
    clearTimeout(timer);
    generation++;
    if (value) void load();
  },
  { immediate: true },
);
onUnmounted(() => {
  generation++;
  clearTimeout(timer);
});
</script>
<template>
  <component
    :is="embedded ? 'div' : AppDialog"
    :open="open"
    title="Production hosting"
    :busy="busy"
    @close="emit('close')"
  >
    <p>
      Pin this tenant to a release line. Identitybox manages security and maintenance patches within that
      line; you choose when to upgrade to a newer line.
    </p>
    <p v-if="status && !status.deployment">
      Current version:
      {{ status.lines.find((line) => line.id === status?.line)?.label ?? status.line }} · Following
      the latest release. Pin this version to keep receiving only security patches and bug fixes.
    </p>
    <p v-if="error" class="alert alert-warning" role="alert">{{ error }}</p>
    <template v-if="status?.deployment">
      <dl>
        <dt>Status</dt>
        <dd>
          {{ status.deployment.state === 'local' ? 'Pinned production' : status.deployment.state }}
        </dd>
        <dt>Release line</dt>
        <dd>{{ status.line ?? status.deployment.line ?? 'Awaiting first move' }}</dd>
        <dt>Installed patch</dt>
        <dd>
          {{
            status.line
              ? status.release
              : status.deployment.state === 'local'
                ? status.deployment.release
                : 'Shared application'
          }}
        </dd>
      </dl>
      <p v-if="status.deployment.state === 'queued'">
        Your request for {{ status.deployment.targetLine }} is queued. The operator will move the
        tenant during maintenance. This screen checks progress automatically.
      </p>
      <p v-else>
        Feature upgrades are explicit. Security patches are applied through operator-managed
        maintenance.
      </p>
      <p v-if="status.deployment.error" class="alert alert-warning">
        {{ status.deployment.error }}
      </p>
    </template>
    <template v-if="status">
      <p v-if="!status.available" class="alert alert-info">
        Release-line hosting is not configured for this installation yet.
      </p>
      <p v-else-if="tenant?.mode !== 'production'" class="alert alert-info">
        Make this a private production tenant through the Fork controls first. Connected
        applications and schedules remain under your control.
      </p>
      <form v-else-if="canRequest" @submit.prevent="split">
        <label class="form-label" for="production-line">Release line</label>
        <select
          id="production-line"
          v-model="selectedLine"
          class="form-select mb-3"
          :disabled="busy"
        >
          <option v-for="line in choices" :key="line.id" :value="line.id">
            {{ line.label }}
          </option>
        </select>
        <p>
          Security and maintenance patches are managed by Identitybox. Tenant IDs and URLs are preserved.
          The move requires a maintenance window and cannot be undone from this screen.
        </p>
        <label class="form-label" for="production-confirm"
          >Type {{ tenant?.name }} to confirm</label
        >
        <input
          id="production-confirm"
          v-model="confirmation"
          class="form-control mb-3"
          required
          :disabled="busy"
          autocomplete="off"
        />
        <button
          class="btn btn-primary"
          :disabled="busy || confirmation !== tenant?.name"
          type="submit"
        >
          {{ busy ? 'Requesting…' : status.pinned ? 'Request upgrade' : 'Pin current version' }}
        </button>
      </form>
      <p v-else-if="status.deployment?.state === 'local'">
        No newer release line is currently available.
      </p>
    </template>
    <p v-else-if="!error" role="status">Loading hosting settings…</p>
  </component>
</template>
