<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import { nextTick, onMounted, ref } from 'vue';
import AppDialog from '../../../shared/components/AppDialog.vue';
import StatusBadge from '../../../shared/components/StatusBadge.vue';
import type { Transport } from '../../../../../api/src/contracts/api-client';
type Provider = {
  id: string;
  name: string;
  issuer: string;
  clientId: string;
  hasSecret: boolean;
  authMethod: string;
  scopes: string;
  enabled: boolean;
  allowSignup: boolean;
};
const props = defineProps<{ request: Transport }>();
const providers = ref<Provider[]>([]),
  callback = ref(''),
  error = ref(''),
  busy = ref(false),
  editing = ref(false),
  loading = ref(false);
const providerForm = ref<HTMLFormElement>();
const preset = ref('entra');
const empty = () => ({
  id: '',
  name: 'Microsoft Entra ID',
  issuer: '',
  clientId: '',
  clientSecret: '',
  hasSecret: false,
  authMethod: 'client_secret_post',
  scopes: 'openid profile email',
  enabled: true,
  allowSignup: false,
});
const form = ref(empty());
const tab = ref('connection');
async function load() {
  loading.value = true;
  try {
    const data = await props.request<{ providers: Provider[]; callbackUrl: string }>(
      'identity-providers',
    );
    providers.value = data.providers;
    callback.value = data.callbackUrl;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
function open(provider?: Provider) {
  form.value = provider ? { ...provider, clientSecret: '' } : empty();
  preset.value = provider ? 'custom' : 'entra';
  tab.value = 'connection';
  error.value = '';
  editing.value = true;
}
function choosePreset() {
  form.value.name =
    preset.value === 'entra' ? 'Microsoft Entra ID' : preset.value === 'okta' ? 'Okta' : '';
  form.value.authMethod = preset.value === 'entra' ? 'client_secret_post' : 'client_secret_basic';
}
function closeEditor() {
  editing.value = false;
  form.value.clientSecret = '';
}
async function submitProvider() {
  const element = providerForm.value;
  if (!element) return;
  if (!element.checkValidity()) {
    tab.value = 'connection';
    await nextTick();
    element.querySelectorAll(':invalid').forEach((control) => {
      const details = control.closest('details');
      if (details) details.open = true;
    });
    element.reportValidity();
    return;
  }
  await save();
}
async function save() {
  busy.value = true;
  error.value = '';
  try {
    const { id, hasSecret, ...body } = form.value;
    await props.request(`identity-providers${id ? '/' + id : ''}`, body, id ? 'PUT' : 'POST');
    form.value.clientSecret = '';
    editing.value = false;
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
const deleting = ref<Provider>();
async function remove() {
  if (!deleting.value) return;
  busy.value = true;
  error.value = '';
  try {
    await props.request(`identity-providers/${deleting.value.id}`, undefined, 'DELETE');
    deleting.value = undefined;
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
onMounted(load);
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4">
    <div class="d-flex flex-wrap justify-content-between align-items-start gap-3">
      <div>
        <WorkspaceHeading>Identity providers</WorkspaceHeading>
        <p class="text-body-secondary">Configure OpenID Connect login for this tenant.</p>
      </div>
      <AppButton
        :disabled="busy || loading"
        @click="open()"
        type="submit"
        variant="primary"
        label="Add identity provider"
      />
    </div>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <div class="card p-3 mb-3">
      <label for="oidc-callback" class="form-label">Sign-in redirect URI</label
      ><input id="oidc-callback" class="form-control" readonly :value="callback" />
      <p class="small text-body-secondary mt-2 mb-0">
        Register this exact URI in your provider’s web application. Use the authorization code flow.
      </p>
    </div>
    <p v-if="loading" role="status">Loading identity providers…</p>
    <p v-else-if="!providers.length && !error">No identity providers configured.</p>
    <div
      v-for="provider in providers"
      :key="provider.id"
      class="card p-3 mb-2 d-flex flex-row flex-wrap align-items-center gap-3"
    >
      <div class="flex-grow-1 text-break">
        <strong>{{ provider.name }}</strong
        ><StatusBadge class="ms-2" :status="provider.enabled ? 'Enabled' : 'Disabled'" />
        <div class="small text-break">{{ provider.issuer }}</div>
      </div>
      <AppButton :disabled="busy" @click="open(provider)" type="submit" label="Edit" /><AppButton
        @click="
          error = '';
          deleting = provider;
        "
        :disabled="busy"
        type="submit"
        variant="outline-danger"
        label="Delete"
      />
    </div>
    <AppDialog
      :open="editing"
      :title="form.id ? 'Edit identity provider' : 'Add identity provider'"
      size="large"
      :busy="busy"
      @close="closeEditor"
    >
      <form id="provider-form" ref="providerForm" novalidate @submit.prevent="submitProvider">
        <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
        <nav class="nav nav-tabs mb-3" aria-label="Provider settings">
          <button
            v-for="item in ['connection', 'access']"
            :key="item"
            type="button"
            class="nav-link text-capitalize"
            :aria-pressed="tab === item"
            :disabled="busy"
            :class="{ active: tab === item }"
            @click="tab = item"
          >
            {{ item }}
          </button>
        </nav>
        <fieldset :disabled="busy" v-show="tab === 'connection'" class="border-0 p-0">
          <div class="d-grid gap-3">
            <div v-if="!form.id">
              <label for="provider-preset" class="form-label">Provider</label
              ><select
                id="provider-preset"
                v-model="preset"
                class="form-select"
                @change="choosePreset"
              >
                <option value="entra">Microsoft Entra ID</option>
                <option value="okta">Okta</option>
                <option value="custom">Other OpenID Connect provider</option>
              </select>
            </div>
            <div>
              <label for="provider-name" class="form-label">Display name</label
              ><input
                id="provider-name"
                v-model="form.name"
                class="form-control"
                required
                maxlength="120"
              />
            </div>
            <div>
              <label for="provider-issuer" class="form-label">Issuer URL</label
              ><input
                id="provider-issuer"
                v-model="form.issuer"
                class="form-control"
                type="url"
                required
                :readonly="!!form.id"
                :placeholder="
                  preset === 'entra'
                    ? 'https://login.microsoftonline.com/DIRECTORY-TENANT-ID/v2.0'
                    : 'https://your-org.okta.com'
                "
              />
              <p class="form-text">
                {{
                  preset === 'entra'
                    ? 'Use your directory tenant UUID, not common or organizations.'
                    : 'Use the exact issuer from discovery, including any path or trailing slash. Okta supports the org issuer or a configured authorization server such as /oauth2/default.'
                }}
              </p>
            </div>
            <div>
              <label for="provider-client" class="form-label">Client ID</label
              ><input
                id="provider-client"
                v-model="form.clientId"
                class="form-control"
                required
                :readonly="!!form.id"
              />
            </div>
            <div v-if="form.authMethod !== 'none'">
              <label for="provider-secret" class="form-label">Client secret</label
              ><input
                id="provider-secret"
                v-model="form.clientSecret"
                type="password"
                class="form-control"
                autocomplete="new-password"
                :placeholder="form.hasSecret ? 'Leave blank to keep current secret' : ''"
              />
              <p class="form-text">
                Entra: enter the secret value, not its ID. Secrets are encrypted and never
                displayed.
              </p>
            </div>
            <details>
              <summary>Advanced connection settings</summary>
              <div class="mt-3">
                <label for="provider-auth" class="form-label">Token endpoint authentication</label
                ><select id="provider-auth" v-model="form.authMethod" class="form-select">
                  <option value="client_secret_post">Client secret in request body (Entra)</option>
                  <option value="client_secret_basic">HTTP Basic (Okta)</option>
                  <option value="none">Public client with PKCE</option></select
                ><label for="provider-scopes" class="form-label mt-3">Scopes</label
                ><input id="provider-scopes" v-model="form.scopes" class="form-control" required />
                <p class="form-text">Must include openid.</p>
              </div>
            </details>
          </div>
        </fieldset>
        <fieldset :disabled="busy" v-show="tab === 'access'" class="border-0 p-0">
          <div class="d-grid gap-3">
            <label class="form-check"
              ><input v-model="form.enabled" type="checkbox" class="form-check-input" /> Enable
              login with this provider</label
            ><label class="form-check"
              ><input v-model="form.allowSignup" type="checkbox" class="form-check-input" /> Allow
              onboarded identities to sign in with verified email</label
            >
            <p class="text-body-secondary">
              A verified provider email must match exactly one active identity with enabled login
              access. When disabled, users first log in using a magic link and connect their account
              through Login &amp; security. Unverified email addresses always require explicit
              linking.
            </p>
          </div>
        </fieldset>
      </form>
      <template #footer>
        <AppButton :disabled="busy" @click="closeEditor" label="Cancel" />
        <AppButton
          form="provider-form"
          :disabled="busy"
          type="submit"
          variant="primary"
          :label="busy ? 'Saving…' : 'Save provider'"
        />
      </template>
    </AppDialog>
    <AppDialog
      :open="!!deleting"
      :title="`Delete ${deleting?.name || 'identity provider'}?`"
      :busy="busy"
      @close="deleting = undefined"
    >
      <p>This removes the provider and its account links. Users will need another login method.</p>
      <p v-if="error" role="alert" class="alert alert-danger">{{ error }}</p>
      <template #footer>
        <AppButton :disabled="busy" @click="deleting = undefined" label="Cancel" />
        <AppButton
          :disabled="busy"
          @click="remove"
          variant="danger"
          :label="busy ? 'Deleting…' : 'Delete provider'"
        />
      </template>
    </AppDialog>
  </section>
</template>
