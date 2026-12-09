<script setup lang="ts">
import {
  entraConfiguration,
  entraSettings,
} from '../../../../../api/src/modules/applications/connectors/definitions/entra/web-configuration';
import type { AccountSchema } from '../../../../../api/src/contracts/account-schema';
import ConnectorCredentials from './ConnectorCredentials.vue';
import type { ApplicationObjectTypes } from '../../../../../api/src/contracts/application-object-types';
import { computed, ref, watch } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import {
  scimConfiguration,
  scimSettings,
} from '../../../../../api/src/contracts/connector-configuration';
import type { EntraConfig } from '../../../../../api/src/modules/applications/connectors/definitions/entra/configuration';
import type {
  ScimConfig,
  WebServicesConfig,
} from '../../../../../api/src/modules/applications/connectors/remote-config';
import NamedConnections from './NamedConnections.vue';
import ConnectorConnectionFields from './ConnectorConnectionFields.vue';
import ConnectorResourceFields from './ConnectorResourceFields.vue';
import ConnectorOperationEditor from './ConnectorOperationEditor.vue';
const props = defineProps<{
  request?: ApiRequest;
  type: string;
  existing: boolean;
  disabled: boolean;
  accountSchema?: AccountSchema;
  writeback?: boolean;
  section?: 'connection' | 'operations';
}>();
const emit = defineEmits<{ section: [value: 'connection' | 'operations'] }>();
const scim = defineModel<ScimConfig>('scim', {
  default: () => ({
    baseUrl: '',
    auth: 'bearer',
    usersPath: 'Users',
    groupsPath: 'Groups',
    pageSize: 100,
    aggregateGroups: true,
  }),
});
const entra = defineModel<EntraConfig>('entra', {
  default: () => ({
    directoryId: '',
    clientId: '',
    userProperties: [],
    groupProperties: [],
  }),
});
const web = defineModel<WebServicesConfig>('web', {
  default: () => ({ baseUrl: '', auth: 'bearer', operations: {} }),
});
const secret = defineModel<string>('secret', { required: true });
const credentialSource = defineModel<string>('credentialSource', { default: 'local' });
const credentialReference = defineModel<{ provider: string; secret: string }>(
  'credentialReference',
  { default: () => ({ provider: '', secret: '' }) },
);
const types = defineModel<ApplicationObjectTypes | undefined>('objectTypes');
const operationConfig = computed<WebServicesConfig>({
  get: () => ({ ...config.value, ...(types.value ? { objectTypes: types.value } : {}) }),
  set: (value) => {
    if (types.value && value.objectTypes) types.value = value.objectTypes;
    config.value = value;
  },
});
const localSection = ref('connection');
const section = computed({
  get: () => props.section ?? localSection.value,
  set: (value: string) => {
    localSection.value = value;
    emit('section', value === 'operations' ? 'operations' : 'connection');
  },
});
const config = computed<WebServicesConfig>({
  get: () =>
    props.type === 'scim'
      ? scimConfiguration(scim.value)
      : props.type === 'entra'
        ? entraConfiguration(entra.value)
        : web.value,
  set: (value) => {
    if (props.type === 'scim') scim.value = scimSettings(value);
    else if (props.type === 'entra') entra.value = entraSettings(value);
    else web.value = value;
  },
});
const runtimeCredential = ref(false);
function setRuntimeCredential(value: boolean) {
  runtimeCredential.value = value;
  if (value) {
    secret.value = '';
    credentialSource.value = 'local';
    credentialReference.value = { provider: '', secret: '' };
  }
}
watch(
  () => config.value.protocol?.type,
  () => setRuntimeCredential(false),
  { flush: 'sync' },
);
const tabs = computed(() => [
  'connection',
  ...(config.value.protocol ? ['resources'] : []),
  'operations',
]);
function preset(event: Event) {
  const select = event.target as HTMLSelectElement;
  if (
    Object.keys(config.value.operations).length &&
    !window.confirm('Applying a protocol preset replaces existing operation settings. Continue?')
  ) {
    select.value = config.value.protocol?.type ?? 'custom';
    return;
  }
  const next: WebServicesConfig = {
    ...config.value,
    auth: 'bearer',
    operations: {},
  };
  delete next.oauth2;
  delete next.protocol;
  if (select.value === 'scim')
    next.protocol = {
      type: 'scim',
      version: 1,
      usersPath: 'Users',
      groupsPath: 'Groups',
      pageSize: 100,
      aggregateGroups: true,
    };
  else if (select.value === 'entra')
    Object.assign(
      next,
      entraConfiguration({
        directoryId: '',
        clientId: '',
        userProperties: [],
        groupProperties: [],
      }),
    );
  config.value = next;
}
function invalid(event: Event) {
  const field = event.target as HTMLElement;
  const form = field.closest('form');
  if (form && form.querySelector('input:invalid, select:invalid, textarea:invalid') !== field)
    return;
  section.value =
    (event.target as HTMLElement).closest<HTMLElement>('[data-connector-section]')?.dataset
      .connectorSection ?? 'connection';
}
</script>
<template>
  <fieldset class="m-0 border-0 p-0" :disabled="disabled" @invalid.capture="invalid">
    <legend v-if="props.section !== 'operations'" class="float-none w-auto fs-5 fw-semibold mb-3">
      {{
        writeback
          ? 'Write-back connection'
          : type === 'entra'
            ? 'Microsoft Entra ID'
            : type === 'scim'
              ? 'SCIM 2.0'
              : 'Web services'
      }}
    </legend>
    <nav v-if="!props.section" class="nav nav-tabs mb-3" aria-label="Connector configuration">
      <button
        v-for="tab in tabs"
        :key="tab"
        type="button"
        class="nav-link"
        :aria-pressed="section === tab"
        :class="{ active: section === tab }"
        @click="section = tab"
      >
        {{ tab[0]!.toUpperCase() + tab.slice(1) }}
      </button>
    </nav>
    <div v-show="section === 'connection'" data-connector-section="connection">
      <label class="form-label d-block mt-3 mb-0" v-if="type === 'webservices'"
        >Protocol preset<select
          class="form-select mt-2"
          :value="config.protocol?.type ?? 'custom'"
          :disabled="existing"
          @change="preset"
        >
          <option value="custom">Custom web services</option>
          <option value="scim">SCIM 2.0</option>
          <option value="entra">Microsoft Entra ID</option>
        </select></label
      >
      <ConnectorConnectionFields
        v-model="config"
        :existing="existing"
        :disabled="disabled"
        :request="request"
        @runtime-credential="setRuntimeCredential"
      >
        <ConnectorCredentials
          v-if="config.auth !== 'none' && !runtimeCredential"
          :existing="existing"
          :label="
            config.auth === 'bearer'
              ? 'Bearer token'
              : config.auth === 'oauth2'
                ? 'Client secret'
                : 'Password'
          "
          v-model:secret="secret"
          v-model:credential-source="credentialSource"
          v-model:credential-reference="credentialReference"
        />
      </ConnectorConnectionFields>
      <NamedConnections v-model="config" :disabled="disabled" />
      <p v-if="writeback" class="form-text">
        CSV remains the source for imports. Account changes use this connection and its configured
        operations.
      </p>
    </div>
    <ConnectorResourceFields
      v-if="config.protocol"
      v-show="section === 'resources' || (props.section === 'connection' && !!config.protocol)"
      data-connector-section="resources"
      v-model="config"
      :disabled="disabled"
    />
    <ConnectorOperationEditor
      :account-schema="accountSchema"
      v-show="section === 'operations'"
      data-connector-section="operations"
      v-model="operationConfig"
      :disabled="disabled"
      :writeback="writeback"
    />
  </fieldset>
</template>
