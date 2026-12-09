<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import { onMounted, ref } from 'vue';
import type { Transport } from '../../../../../api/src/contracts/api-client';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import { startOidc, type LoginProvider } from '../oidc';
const props = defineProps<{ request: Transport; tenant: string }>();
const providers = ref<LoginProvider[]>([]),
  error = ref(''),
  busy = ref(false),
  loading = ref(true);
onMounted(async () => {
  try {
    providers.value = await props.request('auth/oidc/accounts');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
});
async function link(id: string) {
  busy.value = true;
  error.value = '';
  try {
    await startOidc(props.request, props.tenant, id, true);
  } catch (e) {
    error.value = (e as Error).message;
    busy.value = false;
  }
}
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4">
    <WorkspaceHeading>Login &amp; security</WorkspaceHeading>
    <p>Connect your login to your organization’s identity provider.</p>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="loading" role="status">Loading login providers…</p>
    <p v-else-if="!providers.length && !error">
      No identity providers are available. Contact your tenant administrator.
    </p>
    <div
      v-for="provider in providers"
      :key="provider.id"
      class="card p-3 mb-2 d-flex flex-row flex-wrap gap-3 justify-content-between align-items-center"
    >
      <strong class="text-break">{{ provider.name }}</strong
      ><span v-if="provider.linked" class="badge text-bg-success">Connected</span
      ><AppButton
        v-else
        :disabled="busy"
        @click="link(provider.id)"
        type="submit"
        variant="outline-primary"
        label="Connect account"
      />
    </div>
  </section>
</template>
