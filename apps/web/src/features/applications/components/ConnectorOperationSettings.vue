<script setup lang="ts">
import type { AccountSchema } from '../../../../../api/src/contracts/account-schema';
import { computed } from 'vue';
import AggregationTypeMapping from './AggregationTypeMapping.vue';
import type { ApplicationObjectTypes } from '../../../../../api/src/contracts/application-object-types';
import {
  inheritedOperation,
  operationAvailable,
  operationTemplate,
} from '../../../../../api/src/contracts/connector-configuration';
import type {
  RemoteAction,
  WebOperation,
  WebServicesConfig,
} from '../../../../../api/src/modules/applications/connectors/remote-config';
const props = defineProps<{
  disabled: boolean;
  accountSchema?: AccountSchema;
  action: RemoteAction;
  title: string;
  defaultDescription?: string;
  defaultPath?: string;
  generic?: boolean;
  objectTypes?: ApplicationObjectTypes;
}>();
const model = defineModel<WebServicesConfig>({ required: true });
const action = computed(() => props.action);
const operation = computed(() => model.value.operations[action.value]);
const mode = computed(() =>
  operation.value
    ? operation.value.enabled
      ? 'custom'
      : 'disabled'
    : model.value.protocol || props.defaultDescription
      ? 'default'
      : 'unconfigured',
);
function changeMode(event: Event) {
  const select = event.target as HTMLSelectElement;
  const next = select.value;
  if (
    ['default', 'unconfigured'].includes(next) &&
    operation.value &&
    !window.confirm('Remove this operation override and restore the connector default?')
  ) {
    select.value = mode.value;
    return;
  }
  const operations = { ...model.value.operations };
  if (next === 'default' || next === 'unconfigured') delete operations[action.value];
  else
    operations[action.value] = {
      ...(operation.value ?? {
        ...operationTemplate(action.value),
        ...(props.defaultPath ? { path: props.defaultPath } : {}),
      }),
      enabled: next === 'custom',
    };
  model.value = { ...model.value, operations };
}
function patch(value: Partial<WebOperation>) {
  model.value = {
    ...model.value,
    operations: {
      ...model.value.operations,
      [action.value]: { ...operation.value!, ...value },
    },
  };
}
</script>
<template>
  <fieldset class="m-0 border-0 p-0" :disabled="disabled">
    <legend class="float-none w-auto fs-5 fw-semibold mb-3">{{ title }}</legend>
    <label class="form-label d-block mb-3"
      >Execution<select class="form-select mt-2" :value="mode" @change="changeMode">
        <option v-if="model.protocol || defaultDescription" value="default">
          Use connector default
        </option>
        <option v-else value="unconfigured">Not configured</option>
        <option value="custom">Custom HTTP request</option>
        <option value="disabled">Disabled</option>
      </select></label
    >
    <p v-if="mode === 'default'" class="form-text">
      {{ defaultDescription ?? inheritedOperation(model, action) }}
      {{
        defaultDescription
          ? ''
          : operationAvailable(model, action)
            ? 'Enabled by the connector.'
            : 'Enable group resources to use this operation.'
      }}
    </p>
    <p v-else-if="mode === 'disabled'" class="form-text">
      {{
        action === 'aggregate'
          ? 'Aggregation is blocked while this configured collection is disabled. Enable it or restore its default before importing.'
          : 'This operation sends no request. Saved request settings are retained while disabled.'
      }}
    </p>
    <template v-if="mode === 'custom' && operation">
      <label v-if="Object.keys(model.connections ?? {}).length" class="form-label d-block my-3"
        >Connection<select
          class="form-select"
          :value="operation.connection ?? ''"
          @change="patch({ connection: ($event.target as HTMLSelectElement).value || undefined })"
        >
          <option value="">Default application connection</option>
          <option v-for="(connection, key) in model.connections" :key="key" :value="key">
            {{ connection.label }}
          </option>
        </select></label
      >
      <p v-if="model.protocol" class="form-text">
        This request replaces the complete inherited operation, including its protocol payload and
        response handling.
      </p>
      <div class="row g-3 mt-0 mb-2">
        <div class="col-12 col-md-3">
          <label class="form-label d-block mb-0"
            >HTTP method<select
              class="form-select mt-2"
              :value="operation.method"
              @change="patch({ method: ($event.target as HTMLSelectElement).value })"
            >
              <option v-for="method in ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']" :key="method">
                {{ method }}
              </option>
            </select></label
          >
        </div>
        <div class="col-12 col-md-9">
          <label class="form-label d-block mb-0"
            >Resource path<input
              class="form-control mt-2"
              :value="operation.path"
              @input="patch({ path: ($event.target as HTMLInputElement).value })"
              required
              :placeholder="defaultPath ?? 'users/{externalId}'"
          /></label>
        </div>
      </div>
      <p class="form-text">
        Paths support {externalId} and {entitlementId}. Values are URL encoded. Account attribute
        mappings are configured under Provisioning policies.
      </p>
      <AggregationTypeMapping
        :account-schema="accountSchema"
        v-if="generic && action === 'aggregate' && objectTypes"
        :model-value="operation.typeMapping"
        @update:model-value="patch({ typeMapping: $event })"
        :types="objectTypes"
        :disabled="disabled"
      />
      <details class="border rounded p-3 mt-4">
        <summary class="fw-semibold">Request and response handling</summary>
        <p class="form-text">
          Use function transform(context). Authentication is added automatically.
        </p>
        <label class="form-label d-block mt-3 mb-0"
          >Request JavaScript<textarea
            class="form-control font-monospace mt-2"
            rows="7"
            :value="operation.requestScript"
            @input="
              patch({
                requestScript: ($event.target as HTMLTextAreaElement).value,
              })
            "
            spellcheck="false"
            placeholder="function transform(context) { return context.request; }"
          ></textarea>
        </label>
        <p class="form-text">
          Context includes action, accountType, entitlementType, attributes, externalId,
          entitlementId, operationId, page, next and request. Return {path, method, headers?,
          body?}.
        </p>
        <label class="form-label d-block mt-3 mb-0"
          >Response JavaScript<textarea
            class="form-control font-monospace mt-2"
            rows="7"
            :value="operation.responseScript"
            @input="
              patch({
                responseScript: ($event.target as HTMLTextAreaElement).value,
              })
            "
            spellcheck="false"
            placeholder="function transform(context) { return context.response.body; }"
          ></textarea>
        </label>
        <p v-if="action !== 'aggregate'" class="form-text">
          Create must return {id}. Other writes return an object or null. HTTP failures remain
          failures.
        </p>
        <p v-if="action === 'aggregate'" class="form-text">
          Return {accounts, authorizations, memberships, next?}. next is a path within the base URL.
        </p>
      </details>
    </template>
    <p v-if="action === 'aggregate'" class="form-text">
      Aggregation runs from Tasks or the application import action. Save the application before
      running it.
    </p>
    <p v-if="action === 'delete'" class="form-text">
      Enabling this operation permits account deletion when the provisioning policy requests it.
    </p>
  </fieldset>
</template>
