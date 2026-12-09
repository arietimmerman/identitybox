<script setup lang="ts">
import { computed } from 'vue';
import { connectorManifest } from '../../../../../api/src/modules/applications/connectors/definitions/catalog';
import type { SettingsConfig } from '../../../../../api/src/modules/applications/connectors/definitions/types';
import { operationLabels } from '../../../../../api/src/contracts/connector-configuration';
import ConnectorCredentials from './ConnectorCredentials.vue';
const props = defineProps<{
  type: string;
  existing: boolean;
  disabled: boolean;
  section: string;
}>();
const model = defineModel<SettingsConfig>({ required: true });
const secret = defineModel<string>('secret', { required: true });
const credentialSource = defineModel<string>('credentialSource', { required: true });
const credentialReference = defineModel<{ provider: string; secret: string }>(
  'credentialReference',
  { required: true },
);
const manifest = computed(() => connectorManifest(props.type));
function patch(key: string, value: string) {
  model.value = { ...model.value, settings: { ...model.value.settings, [key]: value } };
}
</script>
<template>
  <fieldset class="border rounded p-3 my-3" :disabled="disabled">
    <legend class="float-none w-auto px-2 fs-6 fw-semibold">{{ manifest.label }}</legend>
    <template v-if="section === 'connection'">
      <p>
        {{ manifest.description }}
        <a :href="manifest.documentation" target="_blank" rel="noopener noreferrer"
          >Setup documentation</a
        >
      </p>
      <label
        v-for="field in manifest.fields.filter(
          (field) => !field.when || model.settings[field.when.key] === field.when.value,
        )"
        :key="field.key"
        class="form-label d-block my-3"
      >
        {{ field.label
        }}<select
          v-if="field.choices"
          class="form-select"
          :value="model.settings[field.key]"
          :disabled="existing && field.immutable"
          @change="patch(field.key, ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="choice in field.choices" :key="choice.value" :value="choice.value">
            {{ choice.label }}
          </option></select
        ><input
          v-else
          class="form-control"
          :value="model.settings[field.key]"
          :placeholder="field.placeholder"
          :disabled="existing && field.immutable"
          :required="!field.optional || !!field.when"
          autocomplete="off"
          @input="patch(field.key, ($event.target as HTMLInputElement).value)"
        />
      </label>
      <ConnectorCredentials
        :existing="existing"
        :label="manifest.credentialLabel"
        :multiline="manifest.credentialMultiline"
        :help="manifest.credentialHelp"
        v-model:secret="secret"
        v-model:credential-source="credentialSource"
        v-model:credential-reference="credentialReference"
      />
    </template>
    <template v-else>
      <p>Supported operations</p>
      <ul>
        <li v-for="action in manifest.actions" :key="action">{{ operationLabels[action] }}</li>
      </ul>
      <p v-for="(note, action) in manifest.operationNotes" :key="action" class="form-text">
        {{ operationLabels[action] }}: {{ note }}
      </p>
      <p v-if="manifest.actions.length === 1" class="form-text">
        Inventory source. Provisioning changes require another connection or manual fulfillment.
      </p>
    </template>
  </fieldset>
</template>
