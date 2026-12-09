<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { computed } from 'vue';
import type {
  CorrelationConfig,
  CorrelationRule,
} from '../../../../../api/src/modules/applications/correlation.types';
import { parseSchemaPath, schemaPath } from '../../../../../api/src/contracts/account-schema';
import AccountAttributeInput from '../../../shared/components/AccountAttributeInput.vue';
const props = defineProps<{
  accountOptions: { label: string; value: string }[];
  disabled: boolean;
}>();
const model = defineModel<CorrelationConfig | undefined>();
const rules = computed(() =>
  model.value?.mode === 'rules'
    ? model.value.rules
    : model.value && model.value.mode !== 'disabled'
      ? [model.value]
      : [],
);
const identityOptions = ['id', 'displayName', 'email', 'externalId', 'source', 'kind'].map(
  (value) => ({ label: value, value }),
);
function useCustom(enabled: boolean) {
  model.value = enabled ? { mode: 'rules', rules: [newRule()] } : undefined;
}
function newRule(): CorrelationRule {
  return {
    mode: 'attribute',
    accountPath: ['username'],
    identityPath: ['externalId'],
    ignoreCase: false,
  };
}
function patch(index: number, values: Partial<CorrelationRule>) {
  model.value = {
    mode: 'rules',
    rules: rules.value.map((r, i) =>
      i === index
        ? values.mode && values.mode !== r.mode
          ? (values as CorrelationRule)
          : ({ ...r, ...values } as CorrelationRule)
        : r,
    ),
  };
}
function move(index: number, direction: number) {
  const next = [...rules.value];
  [next[index], next[index + direction]] = [next[index + direction]!, next[index]!];
  model.value = { mode: 'rules', rules: next };
}
</script>
<template>
  <fieldset :disabled="disabled" class="border rounded p-3 my-3">
    <legend class="fs-6">Correlation rules</legend>
    <label class="form-check"
      ><input
        class="form-check-input"
        type="checkbox"
        :checked="!!model"
        @change="useCustom(($event.target as HTMLInputElement).checked)"
      />Use rules specific to this account type</label
    >
    <p class="form-text">
      Otherwise use the application's ordered rules. Matches are restricted to compatible identity
      types. Ambiguous matches require review.
    </p>
    <template v-if="model">
      <section v-for="(rule, index) in rules" :key="index" class="border-bottom py-3">
        <div class="d-flex gap-2 align-items-center">
          <strong class="me-auto">Rule {{ index + 1 }}</strong
          ><AppButton
            :disabled="index === 0"
            @click="move(index, -1)"
            class="btn-sm"
            label="Move up"
          /><AppButton
            :disabled="index === rules.length - 1"
            @click="move(index, 1)"
            class="btn-sm"
            label="Move down"
          /><AppButton
            :disabled="rules.length === 1"
            @click="model = { mode: 'rules', rules: rules.filter((_, i) => i !== index) }"
            class="btn-sm"
            variant="outline-danger"
            label="Remove"
          />
        </div>
        <label class="form-label d-block mt-3"
          >Account attribute<AccountAttributeInput
            v-if="rule.mode === 'attribute'"
            :model-value="schemaPath(rule.accountPath)"
            :options="props.accountOptions"
            @update:model-value="patch(index, { accountPath: parseSchemaPath($event) })"
        /></label>
        <label class="form-label d-block mt-3"
          >Identity attribute<AccountAttributeInput
            :model-value="schemaPath(rule.identityPath)"
            :options="identityOptions"
            placeholder="attributes/serviceId"
            @update:model-value="patch(index, { identityPath: parseSchemaPath($event) })"
        /></label>
        <label v-if="rule.mode === 'attribute'" class="form-check"
          ><input
            class="form-check-input"
            type="checkbox"
            :checked="rule.ignoreCase"
            @change="patch(index, { ignoreCase: ($event.target as HTMLInputElement).checked })"
          />Ignore letter case</label
        >
        <details class="mt-3">
          <summary>Advanced matching</summary>
          <label class="form-label d-block mt-3"
            >Method<select
              class="form-select"
              :value="rule.mode"
              @change="
                patch(
                  index,
                  ($event.target as HTMLSelectElement).value === 'javascript'
                    ? {
                        mode: 'javascript',
                        identityPath: rule.identityPath,
                        code: 'return account.attributes.serviceId;',
                      }
                    : newRule(),
                )
              "
            >
              <option value="attribute">Match an attribute</option>
              <option value="javascript">Isolated JavaScript</option>
            </select></label
          ><textarea
            v-if="rule.mode === 'javascript'"
            class="form-control font-monospace"
            :value="rule.code"
            aria-label="Correlation JavaScript"
            rows="5"
            @input="patch(index, { code: ($event.target as HTMLTextAreaElement).value })"
          />
        </details>
      </section>
      <AppButton
        :disabled="rules.length >= 20"
        @click="model = { mode: 'rules', rules: [...rules, newRule()] }"
        class="mt-3"
        variant="outline-primary"
        label="Add fallback rule"
      />
    </template>
  </fieldset>
</template>
