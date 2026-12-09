<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { onMounted, ref } from 'vue';
import type { Transport } from '../../../../../api/src/contracts/api-client';
const props = defineProps<{
  request: Transport;
  authorization: Record<string, string>;
  impersonation?: { email: string; impersonatorEmail: string } | null;
}>();
const emit = defineEmits<{ close: [] }>();
const client = ref<{
    name: string;
    redirectUri: string;
    resource?: string;
    dynamicRegistration?: boolean;
  }>(),
  error = ref(''),
  busy = ref(false);
onMounted(async () => {
  try {
    client.value = await props.request('auth/oauth/describe', props.authorization);
  } catch (e) {
    error.value = (e as Error).message;
  }
});
function cancel() {
  if (client.value) {
    const redirect = new URL(client.value.redirectUri);
    redirect.searchParams.set('error', 'access_denied');
    if (props.authorization.state) redirect.searchParams.set('state', props.authorization.state);
    emit('close');
    location.assign(redirect.toString());
  } else emit('close');
}
async function approve() {
  busy.value = true;
  try {
    const result = await props.request<{ redirectUri: string }>(
      'auth/oauth/authorize',
      props.authorization,
    );
    emit('close');
    location.assign(result.redirectUri);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="card consent-panel shadow-sm">
    <div class="card-body p-4 p-sm-5">
      <h1 id="oauth-consent-title" class="fs-3 mb-4">Authorize assistant or API access</h1>
      <div v-if="error" class="alert alert-danger" role="alert">{{ error }}</div>
      <p v-if="!client && !error" role="status">Loading access request…</p>
      <template v-if="client"
        ><p>
          <strong>{{ client.name }}</strong> wants to use Limosa Identitybox APIs with your platform
          permissions.
        </p>
        <p>
          Access lasts up to one hour and follows your current permissions, including object and tag
          scopes.
        </p>
        <p v-if="impersonation" class="alert alert-warning">
          You are authorizing access as {{ impersonation.email }} while signed in as
          {{ impersonation.impersonatorEmail }}. Actions retain this impersonation attribution.
          Access ends when this impersonation session ends and cannot be refreshed.
        </p>
        <p v-if="client.dynamicRegistration" class="small text-body-secondary">
          This client registered itself. Check its name and return address before allowing access.
        </p>
        <p v-if="client.resource">
          Workspace resource: <code class="consent-address">{{ client.resource }}</code>
        </p>
        <p>
          Return address: <code class="consent-address">{{ client.redirectUri }}</code>
        </p>
        <AppButton
          :disabled="busy"
          @click="approve"
          class="me-2"
          type="submit"
          variant="primary"
          label="Allow access" /></template
      ><AppButton
        :disabled="busy"
        @click="cancel"
        type="submit"
        :label="client ? 'Deny access' : 'Back to workspace'"
      />
    </div>
  </section>
</template>

<style scoped>
.consent-panel {
  width: 100%;
  max-width: 40rem;
}
.consent-address {
  overflow-wrap: anywhere;
}
</style>
