<script setup lang="ts">
import type { AccountSchema } from '../../../../../api/src/contracts/account-schema';
import { computed, nextTick, ref, watch } from 'vue';
import {
  objectTypes,
  type ApplicationObjectType,
} from '../../../../../api/src/contracts/application-object-types';
import {
  accountActions,
  inheritedOperation,
  operationAvailable,
  operationLabels,
} from '../../../../../api/src/contracts/connector-configuration';
import type {
  RemoteAction,
  WebServicesConfig,
  WebOperation,
} from '../../../../../api/src/modules/applications/connectors/remote-config';
import ConnectorOperationSettings from './ConnectorOperationSettings.vue';
const props = defineProps<{
  disabled: boolean;
  accountSchema?: AccountSchema;
  writeback?: boolean;
  allowedActions?: RemoteAction[];
}>();
const model = defineModel<WebServicesConfig>({ required: true });
type Row = {
  key: string;
  label: string;
  scope: string;
  action: RemoteAction;
  category?: 'accounts' | 'entitlements';
  type?: string;
  native?: string;
};
const rows = computed<Row[]>(() => {
  if (props.allowedActions)
    return props.allowedActions.map((action) => ({
      key: action,
      label: operationLabels[action],
      scope: action === 'aggregate' ? 'Aggregation' : 'Provisioning',
      action,
    }));
  const result: Row[] = [];
  for (const action of [
    ...(props.writeback ? [] : ['aggregate' as const]),
    ...accountActions,
    'assign' as const,
    'unassign' as const,
  ])
    result.push({
      key: action === 'aggregate' ? 'combined' : `generic/${action}`,
      label:
        action === 'aggregate' ? 'Aggregate accounts and entitlements' : operationLabels[action],
      scope: 'Generic operations',
      action,
    });
  for (const category of ['accounts', 'entitlements'] as const) {
    for (const type of objectTypes(model.value)[category]) {
      const actions: RemoteAction[] = [
        ...(props.writeback ? [] : ['aggregate' as const]),
        ...(category === 'accounts' ? accountActions : ['assign' as const, 'unassign' as const]),
      ];
      for (const action of actions)
        result.push({
          key: `${category}/${type.key}/${action}`,
          category,
          type: type.key,
          scope: `${category === 'accounts' ? 'Accounts' : 'Entitlements'} · ${type.label}`,
          label:
            action === 'aggregate'
              ? category === 'accounts'
                ? 'Aggregate accounts'
                : 'Aggregate entitlements'
              : operationLabels[action],
          action,
          ...(action === 'aggregate' && type.collection ? { native: type.collection } : {}),
        });
    }
  }
  return result;
});
const selection = ref('');
const selected = computed(() => rows.value.find((row) => row.key === selection.value));
watch(
  rows,
  (list) => {
    if (!list.some((row) => row.key === selection.value)) selection.value = list[0]?.key ?? '';
  },
  { immediate: true },
);
const search = ref('');
const filteredRows = computed(() =>
  rows.value.filter((row) =>
    `${row.label} ${row.scope}`.toLowerCase().includes(search.value.trim().toLowerCase()),
  ),
);
function isDefault(row: Row) {
  return row.type === (row.category === 'accounts' ? 'user' : 'group');
}
function typeOperation(row: Row) {
  return row.category
    ? objectTypes(model.value)[row.category].find((type) => type.key === row.type)?.operations?.[
        row.action
      ]
    : undefined;
}
function explicitOperation(row: Row): WebOperation | undefined {
  return row.category ? typeOperation(row) : model.value.operations[row.action];
}
function status(row: Row) {
  const operation = explicitOperation(row);
  if (operation) return operation.enabled ? 'Custom request' : 'Disabled';
  if (row.native) return 'Built-in collection';
  if (row.category && row.action !== 'aggregate' && model.value.operations[row.action])
    return model.value.operations[row.action]!.enabled ? 'Generic request' : 'Disabled';
  if (row.action === 'aggregate' && row.category && model.value.operations.aggregate)
    return model.value.operations.aggregate.enabled ? 'Combined import' : 'Disabled';
  if ((!row.category || isDefault(row)) && operationAvailable(model.value, row.action)) {
    if (
      row.category === 'entitlements' &&
      row.action === 'aggregate' &&
      model.value.protocol?.type === 'scim' &&
      !model.value.protocol.aggregateGroups
    )
      return 'Disabled';
    return 'Connector default';
  }
  return 'Not configured';
}
const settings = computed<WebServicesConfig>({
  get: () => {
    const row = selected.value!;
    return {
      ...model.value,
      protocol: !row.category || isDefault(row) ? model.value.protocol : undefined,
      operations: explicitOperation(row) ? { [row.action]: explicitOperation(row) } : {},
    };
  },
  set: (value) => {
    const row = selected.value!;
    const operation = value.operations[row.action];
    if (!row.category) {
      const operations = { ...model.value.operations };
      if (operation) operations[row.action] = operation;
      else delete operations[row.action];
      model.value = { ...model.value, operations };
    } else {
      const types = objectTypes(model.value);
      model.value = {
        ...model.value,
        objectTypes: {
          ...types,
          [row.category]: types[row.category].map((type) => {
            if (type.key !== row.type) return type;
            const operations = { ...type.operations };
            if (operation) operations[row.action] = operation;
            else delete operations[row.action];
            return { ...type, operations };
          }),
        },
      };
    }
  },
});
const settingsPanel = ref<HTMLElement>();
function choose(row: Row) {
  selection.value = row.key;
  if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 1199px)').matches)
    void nextTick(() =>
      settingsPanel.value?.scrollIntoView({ block: 'start', behavior: 'smooth' }),
    );
}
function changeCollection(event: Event) {
  const row = selected.value!;
  const collection = (event.target as HTMLSelectElement)
    .value as ApplicationObjectType['collection'];
  const types = objectTypes(model.value);
  const type = types[row.category!].find((type) => type.key === row.type)!;
  if (
    collection &&
    type.operations?.aggregate &&
    !window.confirm('Replace the custom aggregation request with this built-in collection?')
  ) {
    (event.target as HTMLSelectElement).value = type.collection ?? '';
    return;
  }
  model.value = {
    ...model.value,
    objectTypes: {
      ...types,
      [row.category!]: types[row.category!].map((type) => {
        if (type.key !== row.type) return type;
        const operations = { ...type.operations };
        if (collection) delete operations.aggregate;
        return { ...type, collection: collection || undefined, operations };
      }),
    },
  };
}
const defaultDescription = computed(() => {
  const row = selected.value;
  if (!row || !row.category) return undefined;
  if (row.action !== 'aggregate')
    return model.value.operations[row.action]
      ? 'Use the generic request for this action. The request receives accountType and entitlementType in its context.'
      : undefined;
  const protocol = model.value.protocol;
  if (model.value.operations.aggregate)
    return 'The combined import supplies this object type. Configure a custom request to replace its records, or select the generic aggregation operation to edit its shared request.';
  if (!protocol || !isDefault(row)) return undefined;
  if (row.category === 'entitlements' && protocol.type === 'scim' && !protocol.aggregateGroups)
    return 'Group aggregation is disabled in Connection resources. Enable group imports there or configure a custom request.';
  const path =
    protocol.type === 'scim'
      ? row.category === 'accounts'
        ? protocol.usersPath
        : protocol.groupsPath
      : row.category === 'accounts'
        ? 'users'
        : 'groups';
  return `Read ${path} with ${protocol.type === 'scim' ? 'SCIM' : 'Microsoft Graph'} pagination.${row.category === 'entitlements' ? ' Includes direct memberships.' : ''}`;
});
const defaultPath = computed(() => {
  const row = selected.value;
  if (!row?.category || row.action !== 'aggregate') return undefined;
  if (!isDefault(row)) return row.type;
  const protocol = model.value.protocol;
  return row.category === 'accounts'
    ? protocol?.type === 'scim'
      ? protocol.usersPath
      : 'users'
    : protocol?.type === 'scim'
      ? protocol.groupsPath
      : 'groups';
});
function revealInvalid(event: Event) {
  const field = event.target as HTMLElement;
  const row = field.closest<HTMLElement>('[data-operation-key]')?.dataset.operationKey;
  if (row) selection.value = row;
}
</script>
<template>
  <fieldset class="m-0 border-0 p-0" :disabled="disabled" @invalid.capture="revealInvalid">
    <legend class="float-none w-auto fs-5 fw-semibold mb-2">Operations</legend>
    <p class="text-body-secondary mb-4">
      Select an operation to configure aggregation, account changes or entitlement membership.
      Changes are saved with the application.
    </p>
    <div class="row g-4 align-items-start">
      <div class="col-12 col-xl-5">
        <section class="card overflow-hidden" aria-label="Operations list">
          <label class="d-block p-3 mb-0"
            ><span class="visually-hidden">Search operations</span
            ><input
              class="form-control"
              type="search"
              v-model="search"
              placeholder="Search operations or object types"
          /></label>
          <div class="list-group list-group-flush overflow-auto operation-list">
            <button
              v-for="row in filteredRows"
              :key="row.key"
              type="button"
              class="list-group-item list-group-item-action d-flex align-items-center justify-content-between gap-3 p-3 text-start"
              :class="{ active: selection === row.key }"
              :aria-current="selection === row.key ? 'true' : undefined"
              :data-operation="row.action"
              :data-operation-row="row.key"
              :disabled="disabled"
              @click="choose(row)"
            >
              <span class="text-break"
                ><strong>{{ row.label }}</strong
                ><small class="d-block opacity-75 mt-1">{{ row.scope }}</small></span
              >
              <span class="small text-end flex-shrink-0">{{ status(row) }}</span>
            </button>
            <p v-if="!filteredRows.length" class="text-body-secondary p-3 mb-0">
              No matching operations.
            </p>
          </div>
        </section>
      </div>
      <div v-if="selected" class="col-12 col-xl-7">
        <section
          class="card p-3 p-md-4"
          ref="settingsPanel"
          aria-label="Operation settings"
          :data-operation-key="selected.key"
        >
          <p class="small text-body-secondary mb-2">{{ selected.scope }}</p>
          <label
            v-if="
              selected.action === 'aggregate' &&
              selected.category &&
              !isDefault(selected) &&
              model.protocol?.type === 'entra'
            "
            class="form-label d-block mb-3"
            >Aggregation source<select
              class="form-select mt-2"
              :value="selected.native ?? ''"
              @change="changeCollection"
            >
              <option value="">Custom HTTP request</option>
              <option
                v-if="selected.category === 'accounts'"
                value="entra-service-principals"
                :disabled="!!model.operations.aggregate"
              >
                Microsoft Entra service principals
              </option>
              <template v-else
                ><option value="entra-directory-roles" :disabled="!!model.operations.aggregate">
                  Microsoft Entra directory roles
                </option>
                <option value="entra-licenses" :disabled="!!model.operations.aggregate">
                  Microsoft 365 licenses
                </option></template
              >
            </select></label
          >
          <template v-if="selected.native">
            <h3 class="fs-5">{{ selected.label }}</h3>
            <p>
              Uses the built-in {{ selected.native }} collection with Microsoft Graph pagination and
              membership handling.
            </p>
            <p class="form-text mb-0">
              Configure this collection's object type under Account schema. Connection credentials
              are shared with the application.
            </p>
          </template>
          <template v-else>
            <ConnectorOperationSettings
              :account-schema="accountSchema"
              :key="selected.key"
              v-model="settings"
              :action="selected.action"
              :title="selected.label"
              :default-description="defaultDescription"
              :default-path="defaultPath"
              :object-types="objectTypes(model)"
              :generic="!selected.category"
              :disabled="disabled"
            />
            <p
              v-if="selected.action === 'aggregate' && selected.category"
              class="form-text mb-0 mt-3"
            >
              Return {accounts, authorizations, memberships, next?}.
              {{ selected.category === 'accounts' ? 'accountType' : 'kind' }} defaults to
              {{ selected.type }}. Each collection uses its own pagination. Memberships must
              reference accounts and entitlements returned by the full import.
            </p>
            <p
              v-if="
                selected.action === 'aggregate' && selected.category && model.operations.aggregate
              "
              class="form-text"
            >
              The combined import remains active. A custom collection request replaces this type's
              records from that import.
            </p>
          </template>
        </section>
      </div>
    </div>
  </fieldset>
</template>

<style scoped>
.operation-list {
  max-height: 34rem;
}
</style>
