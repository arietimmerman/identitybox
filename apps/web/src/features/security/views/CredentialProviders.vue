<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import { onMounted, ref } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import AppDialog from '../../../shared/components/AppDialog.vue';
const props = defineProps<{ request: ApiRequest }>();
type Provider = {
  id: string;
  name: string;
  type: string;
  location: string;
  linked: boolean;
  secrets: string[];
};
const items = ref<Provider[]>([]),
  error = ref(''),
  busy = ref(false),
  editing = ref(false),
  removing = ref<Provider | null>(null);
const selected = ref(''),
  name = ref('');
const labels: Record<string, string> = {
  'azure-key-vault': 'Azure Key Vault',
  'aws-secrets-manager': 'AWS Secrets Manager',
  'google-secret-manager': 'Google Secret Manager',
};
async function load() {
  items.value = (await props.request<{ items: Provider[] }>('credential-providers')).items;
}
async function run(work: () => Promise<void>) {
  busy.value = true;
  error.value = '';
  try {
    await work();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
function edit(p?: Provider) {
  selected.value = p?.id ?? '';
  name.value = p?.name ?? '';
  editing.value = true;
}
async function save() {
  await run(async () => {
    await props.request(
      `credential-providers/${encodeURIComponent(selected.value)}`,
      { name: name.value },
      'PUT',
    );
    editing.value = false;
    await load();
  });
}
async function remove() {
  if (!removing.value) return;
  await run(async () => {
    await props.request(
      `credential-providers/${encodeURIComponent(removing.value!.id)}`,
      {},
      'DELETE',
    );
    removing.value = null;
    await load();
  });
}
onMounted(() => run(load));
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4">
    <div class="d-flex justify-content-between align-items-start gap-3 mb-4">
      <div>
        <WorkspaceHeading>Credential providers</WorkspaceHeading>
        <p class="text-muted">
          Link a vault once, then choose its secrets in application connections.
        </p>
      </div>
      <AppButton
        :disabled="busy"
        @click="edit()"
        type="submit"
        variant="primary"
        label="Link provider"
      />
    </div>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="!items.some((p) => p.linked) && !busy" class="alert alert-info">
      No providers linked yet. Your deployment operator must approve a vault and its available
      secrets before you can link it.
    </p>
    <div v-for="p in items.filter((p) => p.linked)" :key="p.id" class="card mb-3">
      <div class="card-body">
        <div class="d-flex flex-wrap justify-content-between gap-3">
          <div>
            <h3 class="h5">{{ p.name }}</h3>
            <p class="text-muted mb-1 text-break">{{ labels[p.type] }} · {{ p.location }}</p>
            <p class="mb-0">{{ p.secrets.length }} available secrets</p>
          </div>
          <div class="d-flex align-items-start gap-2">
            <AppButton
              :disabled="busy"
              @click="edit(p)"
              type="submit"
              variant="outline-primary"
              label="Edit"
            /><AppButton
              :disabled="busy"
              @click="removing = p"
              type="submit"
              variant="outline-danger"
              label="Remove link"
            />
          </div>
        </div>
        <details class="mt-3">
          <summary>Available secrets</summary>
          <ul>
            <li v-for="secret in p.secrets" :key="secret">{{ secret }}</li>
          </ul>
        </details>
      </div>
    </div>
    <p class="form-text">
      Vault access uses the deployment's cloud identity. Your operator configures approved providers
      and secrets for both API and workers. Secret values stay in your vault.
    </p>
    <AppDialog
      :open="editing"
      :busy="busy"
      @close="editing = false"
      title="Link credential provider"
    >
      <form @submit.prevent="save">
        <FormField
          label="Approved provider"
          label-class="form-label d-block"
          as="select"
          v-model="selected"
          required
          ><option value="">Choose a provider</option>
          <option v-for="p in items" :key="p.id" :value="p.id">
            {{ labels[p.type] }} — {{ p.id }}
          </option></FormField
        ><FormField
          label="Display name"
          label-class="form-label d-block mt-3"
          v-model="name"
          required
          maxlength="120"
        />
        <p v-if="error" class="text-danger">{{ error }}</p>
        <AppButton
          :disabled="busy || !selected"
          class="mt-3"
          type="submit"
          variant="primary"
          label="Save link"
        />
      </form>
    </AppDialog>
    <AppDialog
      :open="!!removing"
      :busy="busy"
      title="Remove provider link?"
      @close="removing = null"
      ><p>
        Applications using {{ removing?.name }} will fail to read their external credentials on
        subsequent operations. Existing operations may finish. This does not delete vault secrets.
      </p>
      <AppButton
        :disabled="busy"
        @click="remove"
        type="submit"
        variant="danger"
        label="Remove link"
    /></AppDialog>
  </section>
</template>
