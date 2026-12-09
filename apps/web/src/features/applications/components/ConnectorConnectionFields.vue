<script setup lang="ts">
import { computed } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import type { WebServicesConfig } from '../../../../../api/src/modules/applications/connectors/remote-config';
import { connectionEditors } from './connection-editors';
defineProps<{ existing: boolean; disabled: boolean; request?: ApiRequest }>();
const emit = defineEmits<{ runtimeCredential: [value: boolean] }>();
const model = defineModel<WebServicesConfig>({ required: true });
const protocolEditor = computed(() =>
  model.value.protocol ? connectionEditors[model.value.protocol.type] : undefined,
);
function patch(value: Partial<WebServicesConfig>) {
  model.value = { ...model.value, ...value };
}
function oauth(key: 'tokenUrl' | 'clientId' | 'scope', value: string) {
  patch({ oauth2: { tokenUrl: '', clientId: '', scope: '', ...model.value.oauth2, [key]: value } });
}
function authentication(auth: WebServicesConfig['auth']) {
  const value = { ...model.value, auth };
  if (auth === 'oauth2') value.oauth2 ??= { tokenUrl: '', clientId: '', scope: '' };
  else delete value.oauth2;
  model.value = value;
}
</script>
<template>
  <component
    v-if="protocolEditor"
    :is="protocolEditor"
    v-model="model"
    :existing="existing"
    :disabled="disabled"
    :request="request"
    @runtime-credential="emit('runtimeCredential', $event)"
    ><slot
  /></component>
  <fieldset v-else :disabled="disabled" class="connection-fields">
    <legend>Connection</legend>
    <label class="form-label d-block mt-3 mb-0"
      >Base URL<input
        class="form-control"
        :value="model.baseUrl"
        @input="patch({ baseUrl: ($event.target as HTMLInputElement).value })"
        :disabled="existing"
        type="url"
        required
        placeholder="https://service.example.com/api"
    /></label>
    <label class="form-label d-block mt-3 mb-0"
      >Authentication<select
        class="form-select mt-2"
        :value="model.auth"
        @change="
          authentication(($event.target as HTMLSelectElement).value as WebServicesConfig['auth'])
        "
      >
        <option value="bearer">Bearer token</option>
        <option value="basic">Basic authentication</option>
        <option value="oauth2">OAuth client credentials</option>
        <option value="none">None</option>
      </select></label
    >
    <label class="form-label d-block mt-3 mb-0" v-if="model.auth === 'basic'"
      >Username<input
        class="form-control"
        :value="model.username"
        @input="patch({ username: ($event.target as HTMLInputElement).value })"
        required
        autocomplete="off"
    /></label>
    <template v-if="model.auth === 'oauth2' && model.oauth2">
      <label class="form-label d-block mt-3 mb-0"
        >Token URL<input
          class="form-control"
          :value="model.oauth2.tokenUrl"
          @input="oauth('tokenUrl', ($event.target as HTMLInputElement).value)"
          :disabled="existing"
          type="url"
          required
      /></label>
      <label class="form-label d-block mt-3 mb-0"
        >Application (client) ID<input
          class="form-control"
          :value="model.oauth2.clientId"
          @input="oauth('clientId', ($event.target as HTMLInputElement).value)"
          required
      /></label>
      <label class="form-label d-block mt-3 mb-0"
        >Scope<input
          class="form-control"
          :value="model.oauth2.scope"
          @input="oauth('scope', ($event.target as HTMLInputElement).value)"
          required
      /></label>
    </template>
    <slot />
    <p class="form-text">
      Use public HTTPS endpoints. Resource paths are relative to the base URL.
    </p>
  </fieldset>
</template>
