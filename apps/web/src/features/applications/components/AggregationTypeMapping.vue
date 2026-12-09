<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import {
  accountAttributeOptions,
  schemaPath,
  type AccountSchema,
} from '../../../../../api/src/contracts/account-schema';
import AccountAttributeInput from '../../../shared/components/AccountAttributeInput.vue';
import type { ApplicationObjectTypes } from '../../../../../api/src/contracts/application-object-types';
import type {
  WebOperation,
  RecordTypeMapping,
} from '../../../../../api/src/modules/applications/connectors/remote-config';
const props = defineProps<{
  types: ApplicationObjectTypes;
  disabled: boolean;
  accountSchema?: AccountSchema;
}>();
const model = defineModel<WebOperation['typeMapping']>();
type Category = 'accounts' | 'entitlements';
function patch(category: Category, value: RecordTypeMapping | undefined) {
  const next = { ...model.value };
  if (value) next[category] = value;
  else delete next[category];
  model.value = Object.keys(next).length ? next : undefined;
}
function toggle(category: Category, event: Event) {
  patch(
    category,
    (event.target as HTMLInputElement).checked
      ? {
          attribute: 'attributes/type',
          defaultType: category === 'accounts' ? 'user' : 'group',
          rules: [],
        }
      : undefined,
  );
}
function update(category: Category, value: Partial<RecordTypeMapping>) {
  patch(category, { ...model.value![category]!, ...value });
}
function rule(category: Category, index: number, field: 'value' | 'type', event: Event) {
  const rules = model.value![category]!.rules.map((r, i) =>
    i === index ? { ...r, [field]: (event.target as HTMLInputElement).value } : r,
  );
  update(category, { rules });
}
</script>
<template>
  <fieldset :disabled="disabled" class="border rounded p-3 my-3">
    <legend class="float-none w-auto fs-6 fw-semibold">Record type mapping</legend>
    <p class="form-text">
      Classify records after response handling. Rules match the first exact value; unmatched or
      missing values use the default. Use a slash-separated field path such as attributes/category.
      Membership types are inferred from unique external IDs; return explicit types for ambiguous
      IDs.
    </p>
    <section
      v-for="category in ['accounts', 'entitlements'] as const"
      :key="category"
      class="mb-3"
      v-show="category !== 'accounts' || types.accounts.length > 1 || model?.accounts"
    >
      <label class="form-check"
        ><input
          class="form-check-input"
          type="checkbox"
          :checked="!!model?.[category]"
          @change="toggle(category, $event)"
        /><span class="form-check-label">Map {{ category }} to types</span></label
      >
      <template v-if="model?.[category]">
        <div class="row g-3 mt-0">
          <label class="col-md-6 form-label"
            >{{ category === 'accounts' ? 'Account' : 'Entitlement' }} type source
            field<AccountAttributeInput
              :model-value="model[category]!.attribute"
              :options="
                accountAttributeOptions(
                  category === 'accounts'
                    ? accountSchema
                    : types.entitlements.map((type) => ({
                        accountType: type.key,
                        attributes: type.schema ?? [],
                      })),
                ).map((field) => ({ label: field.label, value: schemaPath(field.path) }))
              "
              :disabled="disabled"
              @update:model-value="update(category, { attribute: $event })"
          /></label>
          <label class="col-md-6 form-label"
            >Default {{ category === 'accounts' ? 'account' : 'entitlement' }} type<select
              class="form-select"
              :value="model[category]!.defaultType"
              @change="
                update(category, { defaultType: ($event.target as HTMLSelectElement).value })
              "
            >
              <option v-for="type in props.types[category]" :key="type.key" :value="type.key">
                {{ type.label }}
              </option>
            </select></label
          >
        </div>
        <div
          v-for="(entry, index) in model[category]!.rules"
          :key="index"
          class="row g-2 align-items-end mb-2"
        >
          <label class="col-5 form-label mb-0"
            >Source value<input
              class="form-control"
              :value="entry.value"
              @input="rule(category, index, 'value', $event)"
          /></label>
          <label class="col-5 form-label mb-0"
            >Target type<select
              class="form-select"
              :value="entry.type"
              @change="rule(category, index, 'type', $event)"
            >
              <option v-for="type in props.types[category]" :key="type.key" :value="type.key">
                {{ type.label }}
              </option>
            </select></label
          >
          <div class="col-2">
            <AppButton
              aria-label="Remove type rule"
              @click="
                update(category, { rules: model[category]!.rules.filter((_, i) => i !== index) })
              "
              variant="outline-danger"
              label="×"
            />
          </div>
        </div>
        <AppButton
          @click="
            update(category, {
              rules: [...model[category]!.rules, { value: '', type: model[category]!.defaultType }],
            })
          "
          class="btn-sm"
          label="Add type rule"
        />
      </template>
    </section>
  </fieldset>
</template>
