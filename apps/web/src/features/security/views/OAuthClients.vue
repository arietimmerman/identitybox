<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import { onMounted, ref } from 'vue';
import AppDialog from '../../../shared/components/AppDialog.vue';
import type { Transport } from '../../../../../api/src/contracts/api-client';
type Client = {
  id: string;
  name: string;
  enabled: boolean;
  client_credentials: boolean;
  authorization_code: boolean;
  redirect_uris: string[];
  identity_id: string | null;
  dynamic_registration?: boolean;
  token_endpoint_auth_method?: string;
};
const props = defineProps<{ request: Transport }>();
const items = ref<Client[]>([]),
  total = ref(0),
  offset = ref(0),
  search = ref(''),
  error = ref(''),
  busy = ref(false),
  editing = ref(false),
  secret = ref(''),
  clientId = ref('');
const dynamicClient = ref(false);
const publicClient = ref(false);
const empty = () => ({
  id: '',
  name: '',
  enabled: true,
  clientCredentials: true,
  authorizationCode: false,
  redirectUris: '',
});
const form = ref(empty());
async function load() {
  try {
    const data = await props.request<{ items: Client[]; total: number }>(
      `oauth-clients?search=${encodeURIComponent(search.value)}&offset=${offset.value}`,
    );
    items.value = data.items;
    total.value = data.total;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function open(c?: Client) {
  secret.value = '';
  dynamicClient.value = !!c?.dynamic_registration;
  publicClient.value = c?.token_endpoint_auth_method === 'none';
  form.value = c
    ? {
        id: c.id,
        name: c.name,
        enabled: c.enabled,
        clientCredentials: c.client_credentials,
        authorizationCode: c.authorization_code,
        redirectUris: c.redirect_uris.join('\n'),
      }
    : empty();
  editing.value = true;
}
async function save() {
  busy.value = true;
  error.value = '';
  try {
    const { id, ...values } = form.value;
    const result = await props.request<{ id: string; clientSecret?: string }>(
      `oauth-clients${id ? '/' + id : ''}`,
      {
        ...values,
        redirectUris: values.redirectUris
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      },
      id ? 'PUT' : 'POST',
    );
    editing.value = false;
    secret.value = result.clientSecret ?? '';
    clientId.value = result.id;
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function rotate(c: Client) {
  busy.value = true;
  try {
    const result = await props.request<{ clientSecret: string }>(
      `oauth-clients/${c.id}/rotate-secret`,
      {},
    );
    secret.value = result.clientSecret;
    clientId.value = c.id;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
function page(delta: number) {
  offset.value += delta;
  void load();
}
onMounted(load);
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4">
    <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
      <WorkspaceHeading>OAuth clients</WorkspaceHeading>
      <AppButton @click="open()" type="submit" variant="primary" label="Create client" />
    </div>
    <p>
      Service clients have governed non-human identities. Assign and provision their permissions.
      Dynamically registered MCP clients use each consenting user’s current permissions.
    </p>
    <div v-if="error" class="alert alert-danger" role="alert">{{ error }}</div>
    <div v-if="secret" class="alert alert-warning">
      <p>Save this secret now. It is only shown once. Rotation revokes existing tokens.</p>
      <div>
        Client ID: <code>{{ clientId }}</code>
      </div>
      <div>
        Client secret: <code>{{ secret }}</code>
      </div>
      <AppButton @click="secret = ''" class="btn-sm mt-2" type="submit" label="Dismiss secret" />
    </div>
    <form
      class="d-flex gap-2 mb-3"
      @submit.prevent="
        offset = 0;
        load();
      "
    >
      <input
        v-model="search"
        aria-label="Search clients"
        class="form-control"
        placeholder="Search clients"
        maxlength="200"
      /><AppButton type="submit" variant="outline-primary" label="Search" />
    </form>
    <table class="table">
      <thead>
        <tr>
          <th>Name</th>
          <th>Status</th>
          <th>Grants</th>
          <th>Governance</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="c in items" :key="c.id">
          <td>
            {{ c.name }}
            <div class="small text-body-secondary">{{ c.id }}</div>
          </td>
          <td>{{ c.enabled ? 'Enabled' : 'Disabled' }}</td>
          <td>
            <div v-if="c.client_credentials">Client credentials</div>
            <div v-if="c.authorization_code">Authorization code</div>
          </td>
          <td>
            <span v-if="c.dynamic_registration">Delegated user access</span
            ><a v-else :href="`#identities/${c.identity_id}`">Manage identity and access</a>
          </td>
          <td>
            <AppButton
              @click="open(c)"
              class="btn-sm me-2"
              type="submit"
              variant="outline-primary"
              label="Configure"
            /><AppButton
              v-if="c.token_endpoint_auth_method !== 'none'"
              :disabled="busy"
              @click="rotate(c)"
              class="btn-sm"
              type="submit"
              label="Rotate secret"
            />
          </td>
        </tr>
      </tbody>
    </table>
    <div class="d-flex gap-2 align-items-center">
      <AppButton :disabled="offset === 0" @click="page(-50)" type="submit" label="Previous" /><span
        >{{ total }} clients</span
      ><AppButton :disabled="offset + 50 >= total" @click="page(50)" type="submit" label="Next" />
    </div>
    <AppDialog
      v-if="editing"
      :open="editing"
      :busy="busy"
      :title="form.id ? 'Configure OAuth client' : 'Create OAuth client'"
      @close="editing = false"
    >
      <form @submit.prevent="save">
        <FormField
          label="Name"
          label-class="form-label w-100"
          v-model="form.name"
          required
          maxlength="120"
        />
        <label class="d-block mb-2"><input v-model="form.enabled" type="checkbox" /> Enabled</label>
        <label class="d-block mb-2"
          ><input v-model="form.clientCredentials" type="checkbox" :disabled="dynamicClient" />
          Client credentials grant</label
        >
        <label class="d-block mb-2"
          ><input v-model="form.authorizationCode" type="checkbox" :disabled="dynamicClient" />
          Authorization code grant for humans</label
        >
        <p v-if="form.authorizationCode" class="small">
          Humans approve access using their own permissions. PKCE (S256) is required.
          <span v-if="!publicClient">The client secret is also required.</span>
        </p>
        <FormField
          label="Redirect URIs (one per line)"
          label-class="form-label w-100"
          as="textarea"
          v-model="form.redirectUris"
          rows="4"
          :required="form.authorizationCode"
        />
        <p class="small text-body-secondary">
          HTTPS is required except for loopback development. Saving configuration revokes existing
          tokens and pending codes.
        </p>
        <div v-if="error" class="alert alert-danger">{{ error }}</div>
        <AppButton :disabled="busy" type="submit" variant="primary" label="Save" />
      </form>
    </AppDialog>
  </section>
</template>
