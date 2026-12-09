<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import CredentialReferencePicker from '../../../shared/components/CredentialReferencePicker.vue';
import { computed, ref } from 'vue';
import type {
  NamedConnection,
  WebServicesConfig,
} from '../../../../../api/src/modules/applications/connectors/remote-config';
import ConnectorConnectionFields from './ConnectorConnectionFields.vue';
const props = defineProps<{ disabled: boolean }>();
const model = defineModel<WebServicesConfig>({ required: true });
const selected = ref('');
const initialKeys = new Set(Object.keys(model.value.connections ?? {}));
const connection = computed(() => model.value.connections?.[selected.value]);
function patch(value: Partial<NamedConnection>) {
  if (!connection.value) return;
  model.value = {
    ...model.value,
    connections: {
      ...model.value.connections,
      [selected.value]: { ...connection.value, ...value },
    },
  };
}
const settings = computed<WebServicesConfig>({
  get: () => ({ baseUrl: '', auth: 'none' as const, ...connection.value, operations: {} }),
  set: (value) =>
    patch({
      baseUrl: value.baseUrl,
      auth: value.auth,
      username: value.username,
      oauth2: value.oauth2,
    }),
});
function add() {
  let key = 'connection',
    n = 2;
  while (Object.hasOwn(model.value.connections ?? {}, key)) key = `connection_${n++}`;
  model.value = {
    ...model.value,
    connections: {
      ...model.value.connections,
      [key]: { label: 'Additional API', baseUrl: '', auth: 'none' },
    },
  };
  selected.value = key;
}
</script>
<template>
  <details class="border rounded p-3 my-3">
    <summary>Additional API connections</summary>
    <p class="form-text">
      Use a named connection when a type needs another API destination or credential. Choose it on
      each custom operation.
    </p>
    <div class="d-flex gap-2 my-3">
      <select class="form-select" v-model="selected" aria-label="Named connection">
        <option value="">Choose a connection</option>
        <option v-for="(item, key) in model.connections" :key="key" :value="key">
          {{ item.label }}
        </option>
      </select>
      <AppButton
        :disabled="disabled || Object.keys(model.connections ?? {}).length >= 20"
        @click="add"
        variant="outline-primary"
        label="Add connection"
      />
    </div>
    <fieldset v-if="connection" :disabled="disabled">
      <legend class="fs-6">{{ connection.label }}</legend>
      <label class="form-label d-block my-3"
        >Name<input
          class="form-control"
          :value="connection.label"
          maxlength="120"
          required
          @input="patch({ label: ($event.target as HTMLInputElement).value })"
      /></label>
      <ConnectorConnectionFields
        v-model="settings"
        :existing="initialKeys.has(selected)"
        :disabled="disabled"
      />
      <template v-if="connection.auth !== 'none'">
        <CredentialReferencePicker
          :model-value="connection.credentialReference ?? { provider: '', secret: '' }"
          @update:model-value="patch({ credentialReference: $event })"
        />
      </template>
      <p class="form-text">
        Saved destinations are fixed to preserve source identifiers. Disable operations to stop
        using a connection.
      </p>
    </fieldset>
  </details>
</template>
