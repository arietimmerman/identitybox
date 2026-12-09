<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { ref, watch, onUnmounted } from 'vue';
import IdentitySelector from '../../../shared/components/IdentitySelector.vue';
import AppDialog from '../../../shared/components/AppDialog.vue';
import type { ApiRequest } from '../../../shared/api/api-client';
const props = defineProps<{ request: ApiRequest; open: boolean; embedded?: boolean }>();
const emit = defineEmits<{ close: []; busy: [value: boolean] }>();
const tenant = ref<{ name: string; mode: string; sourceTenantId?: string; snapshotAt?: string }>();
const canPublishDemo = ref(false);
const dedicatedHosting = ref(false);
const name = ref(''),
  error = ref(''),
  busy = ref(false),
  confirm = ref(''),
  confirmed = ref(false);
watch(busy, (value) => emit('busy', value));
const jobs = ref<{ id: string; name: string; status: string; error?: string; createdAt: string }[]>(
  [],
);
const accessGranted = ref(false);
async function grantAccess(identity: { id: string } | null) {
  if (!identity) return;
  await perform(async () => {
    await props.request('tenant/forks/access', { identityId: identity.id });
    accessGranted.value = true;
  });
}
const offset = ref(0),
  deleting = ref(false),
  deleteName = ref('');
async function deleteFork() {
  await perform(async () => {
    await props.request('tenant/forks/delete', { name: deleteName.value });
    location.assign('/');
  });
}
let timer: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
let key = crypto.randomUUID();
async function load() {
  const capabilities = await props.request<{ canPublishDemo: boolean; dedicatedHosting?: boolean }>(
    'tenant/forks/capabilities',
  );
  canPublishDemo.value = capabilities.canPublishDemo;
  dedicatedHosting.value = capabilities.dedicatedHosting === true;
  tenant.value = await props.request('tenant');
  jobs.value = await props.request(`tenant/forks?offset=${offset.value}`);
  clearTimeout(timer);
  if (!disposed && props.open && jobs.value.some((j) => ['queued', 'running'].includes(j.status)))
    timer = setTimeout(() => void perform(load), 3000);
}
async function perform(fn: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await fn();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function create() {
  await perform(async () => {
    await props.request('tenant/forks', { name: name.value, idempotencyKey: key });
    key = crypto.randomUUID();
    await load();
  });
}
async function openFork(id: string) {
  await perform(async () => {
    const r = await props.request<{ tenantId: string; token: string }>(
      `tenant/forks/${id}/open`,
      {},
    );
    sessionStorage.setItem(`identitybox.token.${r.tenantId}`, r.token);
    location.assign(`/${r.tenantId}/`);
  });
}
async function changeMode() {
  await perform(async () => {
    await props.request('tenant/forks/mode', { mode: confirm.value, confirmed: true });
    location.reload();
  });
}
watch(
  () => props.open,
  async (opened) => {
    confirm.value = '';
    confirmed.value = false;
    deleting.value = false;
    deleteName.value = '';
    accessGranted.value = false;
    if (opened)
      await perform(async () => {
        await load();
        name.value = `${tenant.value?.name ?? 'Tenant'} — sandbox`.slice(0, 120);
      });
    else clearTimeout(timer);
  },
  { immediate: true },
);
onUnmounted(() => {
  disposed = true;
  clearTimeout(timer);
});
</script>
<template>
  <component
    :is="embedded ? 'div' : AppDialog"
    :open="open"
    title="Tenant administration"
    :busy="busy"
    @close="emit('close')"
  >
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <template v-if="tenant">
      <p>
        <strong>{{ tenant.name }}</strong> · {{ tenant.mode }}
      </p>
      <p v-if="tenant.snapshotAt" class="text-body-secondary small">
        Copied {{ new Date(tenant.snapshotAt).toLocaleString() }}. Historical records include
        evidence inherited from the source.
      </p>
      <p v-if="dedicatedHosting" class="alert alert-info">
        This tenant uses pinned production hosting. Creating new forks and retiring this deployment
        require operator support.
      </p>
      <form v-else @submit.prevent="create">
        <h3 class="fs-6">Fork tenant</h3>
        <p class="small">
          Create a private sandbox with business data and history. Credentials and sessions are
          excluded, schedules start disabled, and external execution is blocked.
        </p>
        <label class="form-label" for="fork-name">New tenant name</label>
        <input id="fork-name" v-model="name" class="form-control" maxlength="120" required />
        <AppButton
          :disabled="busy || !name.trim()"
          class="mt-2"
          type="submit"
          variant="primary"
          label="Create fork"
        />
      </form>
      <ul class="list-group my-3">
        <li v-for="job in jobs" :key="job.id" class="list-group-item">
          <div class="d-flex align-items-center gap-2">
            <span class="me-auto">{{ job.name }} · {{ job.status }}</span
            ><AppButton
              v-if="job.status === 'ready'"
              :disabled="busy"
              @click="openFork(job.id)"
              class="btn-sm"
              type="submit"
              variant="outline-primary"
              label="Open"
            />
          </div>
          <small>{{ new Date(job.createdAt).toLocaleString() }}</small>
          <p v-if="job.error" class="text-danger mb-0">{{ job.error }}</p>
        </li>
      </ul>
      <div v-if="!dedicatedHosting" class="d-flex gap-2 mb-3">
        <AppButton
          :disabled="busy || !offset"
          @click="
            offset -= 25;
            perform(load);
          "
          class="btn-sm"
          type="submit"
          label="Previous"
        /><AppButton
          :disabled="busy || jobs.length < 25"
          @click="
            offset += 25;
            perform(load);
          "
          class="btn-sm"
          type="submit"
          label="Next"
        />
      </div>
      <hr />
      <div v-if="tenant.sourceTenantId" class="mb-3">
        <h3 class="fs-6">Additional access</h3>
        <p class="small">
          Copied login accounts stay blocked until explicitly granted access here. The person must
          have platform login access.
          {{
            dedicatedHosting
              ? 'Use this tenant’s direct URL to sign in after access is granted.'
              : 'They can then open this tenant from the tenant manager.'
          }}
        </p>
        <IdentitySelector
          :request="request"
          model-value=""
          clear-on-select
          label="Grant fork access"
          title="Choose an identity"
          @select="grantAccess"
        />
        <p v-if="accessGranted" class="text-success" role="status">Access granted.</p>
      </div>
      <AppButton
        v-if="tenant.sourceTenantId && !dedicatedHosting"
        @click="deleting = !deleting"
        class="mb-3"
        type="submit"
        variant="outline-danger"
        label="Delete this fork"
      />
      <form v-if="deleting" class="mb-3" @submit.prevent="deleteFork">
        <label for="delete-fork-name" class="form-label"
          >Type {{ tenant.name }} to permanently delete this tenant and its data.</label
        ><input id="delete-fork-name" v-model="deleteName" class="form-control" /><AppButton
          :disabled="busy || deleteName !== tenant.name"
          class="mt-2"
          type="submit"
          variant="danger"
          label="Delete permanently"
        />
      </form>
      <AppButton
        v-if="tenant.mode === 'sandbox' && tenant.sourceTenantId"
        @click="
          confirm = 'production';
          confirmed = false;
        "
        class="me-2"
        type="submit"
        variant="outline-primary"
        label="Promote to production"
      />
      <AppButton
        v-if="canPublishDemo && tenant.mode !== 'demo'"
        @click="
          confirm = 'demo';
          confirmed = false;
        "
        type="submit"
        label="Publish as demo"
      />
      <AppButton
        v-if="tenant.mode === 'demo'"
        @click="
          confirm = 'sandbox';
          confirmed = false;
        "
        type="submit"
        label="Stop public access"
      />
      <form v-if="confirm" class="mt-3" @submit.prevent="changeMode">
        <p v-if="confirm === 'production'">
          This tenant will operate independently in production. Configure fresh credentials and
          explicitly enable integrations and schedules. Historical work will not replay. Changes
          cannot be merged back.
        </p>
        <p v-else-if="confirm === 'demo'">
          Anyone with this tenant URL will be able to browse its business data, configuration and
          history without signing in. Only local demo data without external integrations can be
          published.
        </p>
        <p v-else>
          Anonymous visitors will lose access immediately. This tenant will remain a private
          sandbox.
        </p>
        <label class="form-check"
          ><input v-model="confirmed" class="form-check-input" type="checkbox" required /><span
            class="form-check-label"
            >{{
              confirm === 'demo'
                ? 'I confirm all visible data is suitable for public access.'
                : 'I understand and confirm this change.'
            }}</span
          ></label
        >
        <AppButton
          :disabled="busy || !confirmed"
          class="mt-2"
          type="submit"
          variant="primary"
          label="Confirm"
        />
      </form>
    </template>
  </component>
</template>
