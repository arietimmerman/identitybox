<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { computed, nextTick, ref, watch } from 'vue';
import type {
  AccountSchema,
  AccountSchemaAttribute,
} from '../../../../../api/src/contracts/account-schema';
import TypeCorrelationRules from './TypeCorrelationRules.vue';
import OwnerSelector from '../../../shared/components/OwnerSelector.vue';
import AccountAttributeInput from '../../../shared/components/AccountAttributeInput.vue';
import {
  accountAttributeOptions,
  schemaPath,
  parseSchemaPath,
} from '../../../../../api/src/contracts/account-schema';
import AccountSchemaEditor from './AccountSchemaEditor.vue';
import type {
  ApplicationObjectTypes,
  ApplicationObjectType,
} from '../../../../../api/src/contracts/application-object-types';
import type {
  RemoteAction,
  WebServicesConfig,
} from '../../../../../api/src/modules/applications/connectors/remote-config';
import ConnectorOperationEditor from './ConnectorOperationEditor.vue';
const props = defineProps<{
  remote?: WebServicesConfig;
  fixedTypes?: boolean;
  identityTypes?: { key: string; displayName: string; category?: string }[];
  request?: <T>(path: string, body?: unknown, method?: string) => Promise<T>;
  csv: boolean;
  disabled: boolean;
  existing?: ApplicationObjectTypes;
}>();
const model = defineModel<ApplicationObjectTypes>({ required: true });
const accountSchema = defineModel<AccountSchema>('accountSchema', { required: true });
const accountTypeColumn = defineModel<string>('accountTypeColumn', { default: '' });
const columns = defineModel<{ type: string; column: string; separator: string }[]>('columns', {
  default: () => [],
});
const category = ref<'accounts' | 'entitlements'>('accounts');
const selectedKey = ref(model.value.accounts[0]?.key ?? 'user');
const detailTab = ref('attributes');
const assignmentAccountType = ref('');
const adding = ref(false);
const managingAccountTypes = ref(false);
const showAccountTypes = computed(
  () => managingAccountTypes.value || model.value.accounts.length > 1 || !!accountTypeColumn.value,
);
const confirmingRemoval = ref(false);
const nameInput = ref<HTMLInputElement>();
function focusName() {
  void nextTick(() => {
    nameInput.value?.focus();
    nameInput.value?.select?.();
  });
}
watch([category, selectedKey], () => {
  adding.value = false;
  confirmingRemoval.value = false;
  assignmentAccountType.value = '';
});
const schemaAttributes = computed<AccountSchemaAttribute[]>({
  get: () =>
    category.value === 'accounts'
      ? (accountSchema.value.find((type) => type.accountType === selectedKey.value)?.attributes ??
        [])
      : (selected.value?.schema ?? []),
  set: (attributes) => {
    if (category.value === 'entitlements') patch({ schema: attributes });
    else
      accountSchema.value = [
        ...accountSchema.value.filter((type) => type.accountType !== selectedKey.value),
        { accountType: selectedKey.value, attributes },
      ];
  },
});
const selected = computed(() =>
  model.value[category.value].find((t) => t.key === selectedKey.value),
);
const selectedIndex = computed(() =>
  model.value[category.value].findIndex((t) => t.key === selectedKey.value),
);
const isDefault = computed(
  () => selectedKey.value === (category.value === 'accounts' ? 'user' : 'group'),
);
const keyLocked = computed(
  () =>
    isDefault.value || props.existing?.[category.value].some((t) => t.key === selectedKey.value),
);
const allowedActions = computed<RemoteAction[]>(() => [
  ...(props.csv || selected.value?.collection || assignmentAccountType.value
    ? []
    : ['aggregate' as const]),
  ...(category.value === 'accounts'
    ? (['create', 'update', 'enable', 'disable', 'delete'] as const)
    : (['assign', 'unassign'] as const)),
]);
function revealInvalid(event: Event) {
  const field = event.target as HTMLElement;
  const panel = field.closest<HTMLElement>('[data-type-panel]');
  if (panel) detailTab.value = panel.dataset.typePanel!;
}
function choose(next: 'accounts' | 'entitlements') {
  category.value = next;
  selectedKey.value = model.value[next][0]!.key;
  detailTab.value = 'attributes';
}
function patch(patch: Partial<ApplicationObjectType>) {
  const previous = selectedKey.value;
  model.value = {
    ...model.value,
    [category.value]: model.value[category.value].map((t, i) =>
      i === selectedIndex.value ? { ...t, ...patch } : t,
    ),
  };
  if (patch.key !== undefined) {
    selectedKey.value = patch.key;
    if (category.value === 'entitlements')
      columns.value = columns.value.map((c) =>
        c.type === previous ? { ...c, type: patch.key! } : c,
      );
    else
      accountSchema.value = accountSchema.value.map((type) =>
        type.accountType === previous ? { ...type, accountType: patch.key! } : type,
      );
  }
}
function addPreset(collection: NonNullable<ApplicationObjectType['collection']>) {
  const next =
    collection === 'entra-service-principals'
      ? {
          key: 'service_principal',
          label: 'Service principals',
          accountKind: 'service' as const,
          correlate: false,
        }
      : collection === 'entra-directory-roles'
        ? { key: 'directory_role', label: 'Directory roles' }
        : { key: 'license', label: 'Licenses' };
  let key = next.key,
    suffix = 2;
  while (model.value[category.value].some((t) => t.key === key)) key = `${next.key}_${suffix++}`;
  model.value = {
    ...model.value,
    [category.value]: [...model.value[category.value], { ...next, key, collection }],
  };
  selectedKey.value = key;
  detailTab.value = 'details';
  focusName();
}
function rename(event: Event) {
  const input = event.target as HTMLInputElement;
  const duplicate = model.value[category.value].some(
    (t) => t !== selected.value && t.key === input.value,
  );
  input.setCustomValidity(duplicate ? 'This type key is already in use.' : '');
  if (!duplicate) patch({ key: input.value });
}
function add() {
  const base = category.value === 'accounts' ? 'service_account' : 'role';
  let key = base,
    suffix = 2;
  while (model.value[category.value].some((t) => t.key === key)) key = `${base}_${suffix++}`;
  model.value = {
    ...model.value,
    [category.value]: [
      ...model.value[category.value],
      {
        key,
        label: category.value === 'accounts' ? 'Service accounts' : 'Roles',
        ...(category.value === 'accounts'
          ? { correlate: false, accountKind: 'service' as const }
          : {}),
      },
    ],
  };
  selectedKey.value = key;
  detailTab.value = 'details';
  focusName();
}
function remove() {
  model.value = {
    ...model.value,
    [category.value]: model.value[category.value].filter((t) => t.key !== selectedKey.value),
  };
  if (category.value === 'entitlements')
    columns.value = columns.value.filter((c) => c.type !== selectedKey.value);
  else
    accountSchema.value = accountSchema.value.filter(
      (type) => type.accountType !== selectedKey.value,
    );
  selectedKey.value = model.value[category.value][0]!.key;
}
const operationConfig = computed<WebServicesConfig>({
  get: () => ({
    baseUrl: props.remote?.baseUrl ?? '',
    auth: props.remote?.auth ?? 'none',
    connections: props.remote?.connections,
    operations: assignmentAccountType.value
      ? (selected.value?.accountOperations?.[assignmentAccountType.value] ?? {})
      : (selected.value?.operations ?? {}),
  }),
  set: (value) =>
    assignmentAccountType.value
      ? patch({
          accountOperations: {
            ...selected.value?.accountOperations,
            [assignmentAccountType.value]: value.operations,
          },
        })
      : patch({ operations: value.operations }),
});
const column = computed(() => columns.value.find((c) => c.type === selectedKey.value));
function setColumn(value: string, separator = column.value?.separator ?? '|') {
  columns.value = [
    ...columns.value.filter((c) => c.type !== selectedKey.value),
    ...(value ? [{ type: selectedKey.value, column: value, separator }] : []),
  ];
}
const sourceFields = computed(() =>
  accountAttributeOptions(accountSchema.value.filter((t) => t.accountType === selectedKey.value))
    .filter((f) => f.path[0] === 'attributes')
    .map((f) => ({ label: f.label, value: schemaPath(f.path.slice(1)) })),
);
function sourceMode(event: Event) {
  const enabled = (event.target as HTMLInputElement).checked;
  patch({
    identitySource: enabled
      ? {
          identityType:
            selected.value?.identityTypes?.[0] ?? props.identityTypes?.[0]?.key ?? 'human',
          displayNamePath: ['displayName'],
          emailPath: ['email'],
        }
      : undefined,
  });
}
const sourceIsHuman = computed(
  () =>
    props.identityTypes?.find((t) => t.key === selected.value?.identitySource?.identityType)
      ?.category === 'person',
);
watch(
  sourceIsHuman,
  (human) => {
    if (human && selected.value?.identitySource)
      patchSource({ ownerIdentityId: undefined, ownerWorkgroupId: undefined });
  },
  { immediate: true },
);
function patchSource(value: Partial<NonNullable<ApplicationObjectType['identitySource']>>) {
  if (selected.value?.identitySource)
    patch({ identitySource: { ...selected.value.identitySource, ...value } });
}
</script>
<template>
  <fieldset :disabled="disabled" @invalid.capture="revealInvalid">
    <legend>Accounts and entitlements</legend>
    <p>
      Configure the account fields and access this application manages. Most applications use one
      account type. Add more only when personal, service or shared accounts need separate settings.
    </p>
    <nav class="nav nav-tabs my-3" aria-label="Object categories">
      <button
        type="button"
        class="nav-link"
        :class="{ active: category === 'accounts' }"
        :aria-pressed="category === 'accounts'"
        @click="choose('accounts')"
      >
        {{ model.accounts.length > 1 ? `Account types (${model.accounts.length})` : 'Accounts' }}
      </button>
      <button
        type="button"
        class="nav-link"
        :class="{ active: category === 'entitlements' }"
        :aria-pressed="category === 'entitlements'"
        @click="choose('entitlements')"
      >
        Entitlement types ({{ model.entitlements.length }})
      </button>
    </nav>
    <AppButton
      v-if="category === 'accounts' && !showAccountTypes && !fixedTypes"
      @click="managingAccountTypes = true"
      :aria-expanded="false"
      class="px-0"
      variant="link"
      label="Configure multiple account types"
    />
    <div v-if="category === 'entitlements' || showAccountTypes" class="border-bottom my-3">
      <nav
        class="nav nav-pills align-items-start gap-2 pb-2 type-tabs"
        :aria-label="category === 'accounts' ? 'Account types' : 'Entitlement types'"
      >
        <button
          v-for="type in model[category]"
          :key="type.key"
          type="button"
          class="nav-link"
          :class="{ active: selectedKey === type.key }"
          :aria-pressed="selectedKey === type.key"
          @click="
            selectedKey = type.key;
            detailTab = 'attributes';
          "
        >
          {{ type.label }}
        </button>
        <button
          type="button"
          class="btn btn-outline-primary"
          v-if="!fixedTypes"
          :aria-label="`Add ${category === 'accounts' ? 'account' : 'entitlement'} type`"
          :disabled="model[category].length >= 50"
          :title="model[category].length >= 50 ? 'Maximum of 50 types reached' : undefined"
          :aria-expanded="remote?.protocol?.type === 'entra' ? adding : undefined"
          @click="remote?.protocol?.type === 'entra' ? (adding = !adding) : add()"
        >
          <span aria-hidden="true" class="me-1">＋</span>
          Add {{ category === 'accounts' ? 'account' : 'entitlement' }} type
        </button>
      </nav>
    </div>
    <p v-if="!fixedTypes && (category === 'entitlements' || showAccountTypes)" class="form-text">
      {{
        model[category].length >= 50
          ? 'Maximum of 50 types reached.'
          : category === 'accounts'
            ? 'Need service accounts or shared accounts? Add an account type, then give it a name and define its fields.'
            : 'Need roles, licenses or other access? Add an entitlement type, then give it a name and define its fields.'
      }}
      Use Save application to save your type changes.
    </p>
    <div v-if="adding" class="border rounded p-3 mb-3">
      <h3 class="fs-6">Add {{ category === 'accounts' ? 'account' : 'entitlement' }} type</h3>
      <p class="form-text">
        Choose a starting point, then configure its name and attributes. Changes are saved with the
        application.
      </p>
      <div class="d-flex flex-wrap gap-2">
        <AppButton @click="add" variant="primary" label="Custom type" />
        <template v-if="remote?.protocol?.type === 'entra'">
          <AppButton
            v-if="category === 'accounts'"
            :disabled="model.accounts.some((t) => t.collection === 'entra-service-principals')"
            @click="addPreset('entra-service-principals')"
            variant="outline-primary"
            label="Service principals"
          />
          <template v-else>
            <AppButton
              :disabled="model.entitlements.some((t) => t.collection === 'entra-directory-roles')"
              @click="addPreset('entra-directory-roles')"
              variant="outline-primary"
              label="Directory roles"
            />
            <AppButton
              :disabled="model.entitlements.some((t) => t.collection === 'entra-licenses')"
              @click="addPreset('entra-licenses')"
              variant="outline-primary"
              label="Licenses"
            />
          </template>
        </template>
        <AppButton @click="adding = false" label="Cancel" />
      </div>
    </div>
    <template v-if="selected">
      <h3 class="fs-5 mt-4">
        {{
          category === 'accounts' && !showAccountTypes ? 'Account configuration' : selected.label
        }}
      </h3>
      <nav class="nav nav-tabs my-3" aria-label="Type settings">
        <button
          type="button"
          class="nav-link"
          :class="{ active: detailTab === 'attributes' }"
          :aria-pressed="detailTab === 'attributes'"
          @click="detailTab = 'attributes'"
        >
          Attributes <span class="badge text-bg-secondary ms-1">{{ schemaAttributes.length }}</span>
        </button>
        <button
          type="button"
          class="nav-link"
          :class="{ active: detailTab === 'details' }"
          :aria-pressed="detailTab === 'details'"
          @click="detailTab = 'details'"
        >
          Settings
        </button>
        <button
          v-if="category === 'accounts'"
          type="button"
          class="nav-link"
          :class="{ active: detailTab === 'linking' }"
          @click="detailTab = 'linking'"
        >
          Identity linking
        </button>
        <button
          type="button"
          class="nav-link"
          v-if="remote"
          :class="{ active: detailTab === 'operations' }"
          :aria-pressed="detailTab === 'operations'"
          @click="detailTab = 'operations'"
        >
          Collection and operations
        </button>
      </nav>
      <section v-if="detailTab === 'linking' && category === 'accounts'" data-type-panel="linking">
        <fieldset class="my-3">
          <legend class="fs-6">Compatible identity types</legend>
          <p class="form-text">
            Leave unchecked to allow all types. Linking is separate from accountable ownership.
          </p>
          <label v-for="type in identityTypes ?? []" :key="type.key" class="form-check">
            <input
              type="checkbox"
              class="form-check-input"
              :checked="selected.identityTypes?.includes(type.key)"
              @change="
                patch({
                  identityTypes: ($event.target as HTMLInputElement).checked
                    ? [...(selected.identityTypes ?? []), type.key]
                    : selected.identityTypes?.filter((key) => key !== type.key),
                })
              "
            />{{ type.displayName }}
          </label>
        </fieldset>
        <label class="form-check my-3"
          ><input
            class="form-check-input"
            type="checkbox"
            :checked="selected.correlate ?? selected.key === 'user'"
            @change="patch({ correlate: ($event.target as HTMLInputElement).checked })"
          />Link to existing identities using correlation rules</label
        >
        <TypeCorrelationRules
          v-if="selected.correlate ?? selected.key === 'user'"
          :model-value="selected.correlation"
          :account-options="
            accountAttributeOptions(accountSchema.filter((t) => t.accountType === selectedKey)).map(
              (f) => ({ label: f.label, value: schemaPath(f.path) }),
            )
          "
          :disabled="disabled"
          @update:model-value="patch({ correlation: $event })"
        />
        <label class="form-check my-3"
          ><input
            class="form-check-input"
            type="checkbox"
            :checked="!!selected.identitySource"
            @change="sourceMode"
          />{{
            showAccountTypes
              ? 'Create and update identities from this account type'
              : 'Create and update identities from these accounts'
          }}</label
        >
        <template v-if="selected.identitySource">
          <label class="form-label d-block my-3"
            >Identity type<select
              class="form-select"
              :value="selected.identitySource.identityType"
              @change="patchSource({ identityType: ($event.target as HTMLSelectElement).value })"
            >
              <option v-for="type in identityTypes ?? []" :key="type.key" :value="type.key">
                {{ type.displayName }}
              </option>
            </select></label
          >
          <label class="form-label d-block my-3"
            >Display name attribute<AccountAttributeInput
              :model-value="schemaPath(selected.identitySource.displayNamePath)"
              :options="sourceFields"
              @update:model-value="patchSource({ displayNamePath: parseSchemaPath($event) })"
          /></label>
          <label class="form-label d-block my-3"
            >Email attribute (may be absent)<AccountAttributeInput
              :model-value="schemaPath(selected.identitySource.emailPath)"
              :options="sourceFields"
              @update:model-value="patchSource({ emailPath: parseSchemaPath($event) })"
          /></label>
          <OwnerSelector
            v-if="request && !sourceIsHuman"
            :identity-id="selected.identitySource.ownerIdentityId ?? ''"
            :workgroup-id="selected.identitySource.ownerWorkgroupId ?? ''"
            :request="request"
            label="Source identity owner"
            category="person"
            @select="
              patchSource({
                ownerIdentityId: $event?.kind === 'identity' ? $event.id : undefined,
                ownerWorkgroupId: $event?.kind === 'workgroup' ? $event.id : undefined,
              })
            "
          />
          <p class="form-text">
            Custom attributes use this identity type's source mappings. The source manages identity
            records by application, account type and external ID.
          </p>
        </template>
      </section>
      <section v-if="detailTab === 'attributes'" data-type-panel="attributes">
        <p class="text-body-secondary">
          {{
            category === 'accounts'
              ? 'Define the account fields available in correlation, identity source mappings and provisioning policies.'
              : 'Describe the fields used by this entitlement type. These definitions document the schema; they do not change imported values.'
          }}
        </p>
        <AccountSchemaEditor
          :key="`${category}/${selectedKey}`"
          v-model="schemaAttributes"
          :disabled="disabled"
          :entitlement="category === 'entitlements'"
        />
        <slot v-if="category === 'accounts'" name="schema-detection" />
      </section>
      <div
        :key="`${category}/${selectedKey}`"
        v-show="detailTab === 'details'"
        data-type-panel="details"
      >
        <label
          class="form-label d-block my-3"
          v-if="remote?.protocol?.type === 'entra' && !isDefault"
          >Collection<select
            class="form-select"
            :value="selected.collection ?? ''"
            @change="
              patch({
                collection: (($event.target as HTMLSelectElement).value ||
                  undefined) as ApplicationObjectType['collection'],
              })
            "
          >
            <option value="">Custom HTTP collection</option>
            <option v-if="category === 'accounts'" value="entra-service-principals">
              Microsoft Entra service principals
            </option>
            <template v-else
              ><option value="entra-directory-roles">Microsoft Entra directory roles</option>
              <option value="entra-licenses">Microsoft 365 licenses</option></template
            >
          </select></label
        >
        <p v-if="selected.collection" class="form-text">
          Imports objects and their direct memberships with Microsoft Graph. The application
          credential needs read permissions for this collection. Configure lifecycle or assignment
          operations separately.
        </p>
        <label class="form-label d-block my-3"
          >Display name<input
            class="form-control"
            ref="nameInput"
            :value="selected.label"
            required
            maxlength="120"
            @input="patch({ label: ($event.target as HTMLInputElement).value })"
        /></label>
        <label
          v-if="category === 'entitlements' || showAccountTypes"
          class="form-label d-block my-3"
          >Stable type key<input
            class="form-control"
            :value="selected.key"
            :readonly="keyLocked"
            required
            pattern="[a-z][a-z0-9_-]{0,63}"
            maxlength="64"
            @change="rename"
        /></label>
        <p v-if="category === 'entitlements' || showAccountTypes" class="form-text">
          Examples: service_principal, service_account, group, role, license. Keys identify imported
          objects and cannot be changed after saving.
        </p>
        <label
          class="form-label d-block my-3"
          v-if="
            category === 'accounts' &&
            (showAccountTypes || (selected.accountKind && selected.accountKind !== 'personal'))
          "
          >Account purpose<select
            class="form-select"
            :value="selected.accountKind ?? 'personal'"
            @change="
              patch({
                accountKind: ($event.target as HTMLSelectElement)
                  .value as ApplicationObjectType['accountKind'],
              })
            "
          >
            <option value="personal">Personal</option>
            <option value="service">Service</option>
            <option value="shared">Shared</option>
          </select></label
        >
        <fieldset
          v-if="
            category === 'entitlements' &&
            (model.accounts.length > 1 || selected.accountTypes?.length)
          "
          class="my-3"
        >
          <legend class="fs-6">Compatible account types</legend>
          <p class="form-text">
            Leave unchecked to allow all configured account types. Compatibility is checked before
            granting access.
          </p>
          <label v-for="type in model.accounts" :key="type.key" class="form-check"
            ><input
              class="form-check-input"
              type="checkbox"
              :checked="selected.accountTypes?.includes(type.key)"
              @change="
                patch({
                  accountTypes: ($event.target as HTMLInputElement).checked
                    ? [...(selected.accountTypes ?? []), type.key]
                    : selected.accountTypes?.filter((key) => key !== type.key),
                })
              "
            />{{ type.label }}</label
          >
        </fieldset>
        <template v-if="csv">
          <datalist id="csv-type-columns">
            <option
              v-for="field in accountAttributeOptions(accountSchema).filter(
                (field) => field.path[0] === 'attributes' && field.path.length === 2,
              )"
              :key="schemaPath(field.path)"
              :value="field.path[1]"
            >
              {{ field.label }}
            </option>
          </datalist>
          <label class="form-label d-block my-3" v-if="category === 'accounts' && showAccountTypes"
            >Account type column<input
              list="csv-type-columns"
              class="form-control"
              v-model="accountTypeColumn"
              placeholder="Optional, e.g. account_type"
          /></label>
          <p v-if="category === 'accounts' && showAccountTypes" class="form-text">
            Column values must match a configured type key. Without this column, every account uses
            the user type.
          </p>
          <template v-else>
            <label class="form-label d-block my-3"
              >Membership column<input
                list="csv-type-columns"
                class="form-control"
                :value="column?.column ?? ''"
                @input="setColumn(($event.target as HTMLInputElement).value)"
                placeholder="e.g. roles"
            /></label>
            <label class="form-label d-block my-3" v-if="column"
              >Value separator<input
                class="form-control"
                :value="column.separator"
                required
                @input="setColumn(column!.column, ($event.target as HTMLInputElement).value)"
            /></label>
            <p class="form-text">
              Each distinct value becomes an entitlement of this type, linked to the account on that
              row.
            </p>
          </template>
        </template>
        <div v-if="!isDefault" class="border-top pt-3 mt-4">
          <AppButton
            v-if="!confirmingRemoval"
            @click="confirmingRemoval = true"
            variant="outline-danger"
            label="Remove type"
          />
          <div v-else role="alert">
            <p>
              Remove {{ selected.label }}, its schema and any disabled provisioning policy from this
              configuration? Types still used by inventory, account routing, enabled provisioning or
              lifecycle rules cannot be removed.
            </p>
            <AppButton @click="remove" class="me-2" variant="danger" label="Remove type" />
            <AppButton @click="confirmingRemoval = false" label="Keep type" />
          </div>
        </div>
      </div>
      <template v-if="remote && detailTab === 'operations'">
        <p v-if="isDefault" class="form-text">
          Unconfigured write operations use the main connector settings. Configure aggregation and
          all object-type operations on the Operations tab.
        </p>
        <p v-else class="form-text">
          Configure an Import operation to read this type alongside the default resources. Return
          {accounts, authorizations, memberships, next?}; accountType or kind is filled from this
          type. Memberships use account, accountType, authorization and entitlementType. Scripts
          also receive accountType and entitlementType.
        </p>
        <label
          v-if="
            category === 'entitlements' &&
            (model.accounts.length > 1 || Object.keys(selected.accountOperations ?? {}).length)
          "
          class="form-label d-block my-3"
          >Receiving account type<select class="form-select" v-model="assignmentAccountType">
            <option value="">Shared operations and aggregation</option>
            <option v-for="type in model.accounts" :key="type.key" :value="type.key">
              {{ type.label }} — assignment overrides
            </option>
          </select></label
        >
        <ConnectorOperationEditor
          :account-schema="accountSchema"
          :key="`${category}/${selectedKey}/${assignmentAccountType}`"
          v-model="operationConfig"
          :disabled="disabled"
          :allowed-actions="allowedActions"
        />
      </template>
    </template>
  </fieldset>
</template>

<style scoped>
.type-tabs {
  min-width: 0;
}
.type-tabs .nav-link {
  overflow-wrap: anywhere;
  max-width: 100%;
}
</style>
