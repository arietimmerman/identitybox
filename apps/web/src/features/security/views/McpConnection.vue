<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { computed, ref, watch } from 'vue';
import AppDialog from '../../../shared/components/AppDialog.vue';
import type { Transport } from '../../../../../api/src/contracts/api-client';
const props = defineProps<{ request: Transport; open: boolean }>();
const emit = defineEmits<{ close: [] }>();
const tab = ref<'ai' | 'api'>('ai');
const openApiUrl =
  typeof window === 'undefined'
    ? '/api/openapi.json'
    : new URL('/api/openapi.json', window.location.href).href;
const apiCopied = ref(false);
const apiCopyError = ref('');
const url = ref(''),
  error = ref(''),
  copied = ref(''),
  busy = ref(false);
const options = computed(() => [
  {
    id: 'workspace',
    label: 'Connect to this workspace',
    description:
      'Sign in with your workspace account using an email magic link or a provider enabled by your workspace administrator. If only email is configured, you’ll see only the magic-link option.',
    url: url.value,
  },
  {
    id: 'manager',
    label: 'Choose a workspace you manage',
    description:
      'Sign in to the workspace manager with an email magic link, GitHub or Google, depending on which providers are enabled. Then choose or create a workspace and approve the connection.',
    url: url.value ? new URL('/mcp', url.value).href : '',
  },
]);
const offset = ref(0),
  total = ref(0);
const connections = ref<{ id: string; name: string; expiresAt: string }[]>([]);
async function load() {
  error.value = '';
  try {
    const [connection, active] = await Promise.all([
      props.request<{ url: string }>('tenant/mcp'),
      props.request<{ items: typeof connections.value; total: number }>(
        `tenant/mcp/connections?offset=${offset.value}`,
      ),
    ]);
    url.value = connection.url;
    connections.value = active.items;
    total.value = active.total;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
watch(
  () => props.open,
  (open) => {
    if (open) {
      offset.value = 0;
      copied.value = '';
      apiCopied.value = false;
      apiCopyError.value = '';
      void load();
    }
  },
  { immediate: true },
);
async function copy(serverUrl: string) {
  try {
    await navigator.clipboard.writeText(serverUrl);
    copied.value = serverUrl;
  } catch {
    error.value = 'Select the server URL and copy it manually.';
  }
}
async function copyOpenApi() {
  try {
    await navigator.clipboard.writeText(openApiUrl);
    apiCopied.value = true;
    apiCopyError.value = '';
  } catch {
    apiCopyError.value = 'Select and copy the OpenAPI URL below.';
  }
}
async function disconnect(id: string) {
  busy.value = true;
  try {
    await props.request(`tenant/mcp/connections/${id}`, undefined, 'DELETE');
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <AppDialog :open="open" title="API & AI connections" :busy="busy" @close="emit('close')">
    <div class="nav nav-pills gap-2 mb-3" aria-label="Connection options">
      <button
        type="button"
        class="nav-link"
        :class="{ active: tab === 'ai' }"
        :aria-pressed="tab === 'ai'"
        @click="tab = 'ai'"
      >
        AI assistant (MCP)
      </button>
      <button
        type="button"
        class="nav-link"
        :class="{ active: tab === 'api' }"
        :aria-pressed="tab === 'api'"
        @click="tab = 'api'"
      >
        API documentation (OpenAPI)
      </button>
    </div>
    <section v-if="tab === 'api'" aria-labelledby="openapi-heading">
      <h3 id="openapi-heading" class="fs-6">Build an API integration</h3>
      <p class="small text-body-secondary">
        Open or import the OpenAPI specification into your API tools to explore management
        endpoints, request fields and authentication requirements.
      </p>
      <p v-if="apiCopyError" class="alert alert-warning" role="status">{{ apiCopyError }}</p>
      <label for="openapi-url" class="form-label">OpenAPI specification URL (JSON)</label>
      <input
        id="openapi-url"
        class="form-control mb-3"
        readonly
        :value="openApiUrl"
        @focus="($event.target as HTMLInputElement).select()"
      />
      <div class="d-flex flex-wrap gap-2 mb-3">
        <a :href="openApiUrl" target="_blank" rel="noopener noreferrer" class="btn btn-primary"
          >Open specification <span class="visually-hidden">(opens in a new tab)</span></a
        >
        <AppButton
          variant="outline-primary"
          :label="apiCopied ? 'Copied' : 'Copy OpenAPI URL'"
          @click="copyOpenApi"
        />
      </div>
      <p class="small text-body-secondary">
        The specification is public and contains no tenant data. API requests require a bearer
        access token and an <code>X-Tenant-Id</code> header, with permissions checked for each
        operation. Administrators can configure service integrations under Administration →
        Configuration → OAuth clients.
      </p>
      <p class="small text-body-secondary mb-0">
        Generated from the management routes and available request schemas. Response schemas are not
        yet fully specified. To connect an AI assistant, use the MCP tab instead.
      </p>
    </section>
    <section v-else aria-label="AI assistant connection">
      <p>
        Choose a server URL for your MCP client. Select Streamable HTTP and OAuth. Client
        registration happens automatically.
      </p>
      <div v-if="error" class="alert alert-danger" role="alert">{{ error }}</div>
      <div v-for="option in options" :key="option.id" class="mb-3">
        <label :for="'mcp-url-' + option.id" class="form-label fw-semibold">{{
          option.label
        }}</label>
        <p class="small text-body-secondary mb-2">{{ option.description }}</p>
        <div class="input-group">
          <input
            :id="'mcp-url-' + option.id"
            class="form-control"
            readonly
            :value="option.url"
            @focus="($event.target as HTMLInputElement).select()"
          />
          <AppButton
            :disabled="!option.url"
            variant="outline-primary"
            :label="copied === option.url && option.url ? 'Copied' : 'Copy URL'"
            :aria-label="'Copy URL to ' + option.label.toLowerCase()"
            @click="copy(option.url)"
          />
        </div>
      </div>
      <p class="small">
        <strong>Already signed in?</strong> Workspace and manager logins are separate. Each browser
        tab holds its own session, so a new authorization tab may ask you to sign in again.
      </p>
      <p class="small">
        <strong>Connecting as another user?</strong> As a workspace administrator, start
        impersonating the user, then use the URL for this workspace. Open the client’s authorization
        link in the tab showing the impersonation banner. Confirm both names on the consent screen
        before approving. The assistant uses that user’s permissions until the token expires or
        impersonation ends.
      </p>
      <h3 class="fs-6">Your active MCP connections</h3>
      <p v-if="!connections.length" class="small text-body-secondary">No active MCP connections.</p>
      <ul v-else class="list-group list-group-flush">
        <li
          v-for="client in connections"
          :key="client.id"
          class="list-group-item px-0 d-flex justify-content-between align-items-center gap-2"
        >
          <div>
            <strong>{{ client.name }}</strong>
            <div class="small text-body-secondary">
              Expires {{ new Date(client.expiresAt).toLocaleString() }}
            </div>
          </div>
          <AppButton
            :disabled="busy"
            @click="disconnect(client.id)"
            class="btn-sm"
            type="submit"
            variant="outline-danger"
            label="Disconnect"
          />
        </li>
      </ul>
      <div v-if="total > 50 || offset > 0" class="d-flex gap-2 mt-2">
        <AppButton
          :disabled="offset === 0 || busy"
          @click="
            offset -= 50;
            load();
          "
          class="btn-sm"
          type="submit"
          label="Previous"
        />
        <span class="small">{{ total }} connections</span>
        <AppButton
          :disabled="offset + 50 >= total || busy"
          @click="
            offset += 50;
            load();
          "
          class="btn-sm"
          type="submit"
          label="Next"
        />
      </div>
    </section>
  </AppDialog>
</template>
