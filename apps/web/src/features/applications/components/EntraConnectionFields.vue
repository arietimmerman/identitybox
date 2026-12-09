<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import type { WorkloadFederationInfo } from '../../../../../api/src/contracts/workload-identity';
import {
  identityboxWorkloadAlias,
  workloadSubject,
} from '../../../../../api/src/modules/applications/connectors/definitions/entra/federation-contract';
import type { WebServicesConfig } from '../../../../../api/src/modules/applications/connectors/remote-config';
const props = defineProps<{ existing: boolean; disabled: boolean; request?: ApiRequest }>();
const emit = defineEmits<{ runtimeCredential: [value: boolean] }>();
const model = defineModel<WebServicesConfig>({ required: true });
const federationInfo = ref<WorkloadFederationInfo | null>(null);
const runtimeCredential = computed(
  () =>
    model.value.protocol?.type === 'entra' && model.value.protocol.workloadIdentity !== undefined,
);
watch(runtimeCredential, (value) => emit('runtimeCredential', value), { immediate: true });
onMounted(async () => {
  if (!props.request) return;
  try {
    federationInfo.value = await props.request<WorkloadFederationInfo>(
      'connectors/entra/federation',
    );
  } catch {
    federationInfo.value = { available: false };
  }
});
const subject = computed(() =>
  federationInfo.value?.tenant && model.value.oauth2
    ? workloadSubject(
        federationInfo.value.tenant,
        model.value.oauth2.tokenUrl.split('/')[3] ?? '',
        model.value.oauth2.clientId,
      )
    : '',
);
function patch(value: Partial<WebServicesConfig>) {
  model.value = { ...model.value, ...value };
}
function oauth(key: 'tokenUrl' | 'clientId', value: string) {
  patch({ oauth2: { tokenUrl: '', clientId: '', scope: '', ...model.value.oauth2, [key]: value } });
}
function federation(value: string | undefined) {
  if (model.value.protocol?.type !== 'entra') return;
  const { workloadIdentity: _alias, ...protocol } = model.value.protocol;
  patch({ protocol: value !== undefined ? { ...protocol, workloadIdentity: value } : protocol });
}
</script>
<template>
  <fieldset :disabled="disabled" class="connection-fields">
    <legend>Connection</legend>
    <p class="form-text">Microsoft Graph · https://graph.microsoft.com/v1.0</p>
    <template v-if="model.oauth2">
      <label class="form-label d-block mt-3 mb-0"
        >Directory (tenant) ID<input
          class="form-control"
          :value="model.oauth2.tokenUrl.split('/')[3] ?? ''"
          :disabled="existing"
          required
          @input="
            oauth(
              'tokenUrl',
              `https://login.microsoftonline.com/${($event.target as HTMLInputElement).value}/oauth2/v2.0/token`,
            )
          "
      /></label>
      <label class="form-label d-block mt-3 mb-0"
        >Application (client) ID<input
          class="form-control"
          :value="model.oauth2.clientId"
          required
          @input="oauth('clientId', ($event.target as HTMLInputElement).value)"
      /></label>
    </template>
    <template v-if="model.protocol?.type === 'entra'">
      <label class="form-label d-block mt-3"
        >Authentication
        <select
          class="form-select"
          :value="
            model.protocol.workloadIdentity === undefined
              ? 'secret'
              : model.protocol.workloadIdentity === identityboxWorkloadAlias
                ? 'federated'
                : 'external'
          "
          @change="
            federation(
              ($event.target as HTMLSelectElement).value === 'federated'
                ? identityboxWorkloadAlias
                : ($event.target as HTMLSelectElement).value === 'external'
                  ? 'default'
                  : undefined,
            )
          "
        >
          <option value="secret">Client secret (local or external provider)</option>
          <option value="federated" :disabled="federationInfo?.available === false">
            Workload identity federation (Limosa Identitybox)
          </option>
          <option value="external">Workload identity federation (external issuer)</option>
        </select>
      </label>
      <label
        v-if="
          model.protocol.workloadIdentity !== undefined &&
          model.protocol.workloadIdentity !== identityboxWorkloadAlias
        "
        class="form-label d-block mt-3"
        >Workload identity alias
        <input
          class="form-control"
          :value="model.protocol.workloadIdentity"
          required
          pattern="[a-zA-Z0-9_-]{1,100}"
          @input="federation(($event.target as HTMLInputElement).value)"
        />
        <span class="form-text"
          >Use the alias configured by your deployment administrator. No client secret is
          required.</span
        >
      </label>
      <div v-if="model.protocol.workloadIdentity === identityboxWorkloadAlias" class="mt-3">
        <template v-if="federationInfo?.available">
          <p class="form-text">
            In the Entra app registration, add a federated credential for an Other issuer with these
            values. Limosa Identitybox manages signing and token renewal automatically.
          </p>
          <label class="form-label d-block"
            >Issuer<input class="form-control" :value="federationInfo.issuer" readonly
          /></label>
          <label class="form-label d-block"
            >Subject identifier<input class="form-control" :value="subject" readonly
          /></label>
          <label class="form-label d-block"
            >Audience<input class="form-control" :value="federationInfo.audience" readonly
          /></label>
        </template>
        <p v-else class="form-text">
          Workload issuer details are unavailable. Check that this deployment has workload
          federation enabled.
        </p>
      </div>
    </template>
    <slot v-if="!runtimeCredential" />
  </fieldset>
</template>
