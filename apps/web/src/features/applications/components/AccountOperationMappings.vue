<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import type { AttributeMapping } from '../../../../../api/src/modules/applications/connectors/config';
import { nextTick, ref } from 'vue';
import AttributeMappingCard from '../../../shared/components/AttributeMappingCard.vue';
import AccountAttributeField from '../../../shared/components/AccountAttributeField.vue';
import TransformPipeline from '../../../shared/components/TransformPipeline.vue';
type Rule = AttributeMapping & { required: boolean };
const props = defineProps<{
  action: 'create' | 'update' | 'enable' | 'disable' | 'delete';
  sourceOptions: { label: string; path: string[] }[];
  disabled: boolean;
  defaultSourcePath?: string[];
  saveHint?: string;
  targetOptions?: { value: string; label: string }[];
}>();
const rules = defineModel<Rule[]>({ required: true });
const expanded = ref(-1);
const targetInput = ref<InstanceType<typeof AccountAttributeField>>();
function addMapping() {
  rules.value.push({
    target: '',
    sourcePath: props.defaultSourcePath ? [...props.defaultSourcePath] : undefined,
    transforms: [],
    missing: 'error',
    required: false,
  });
  expanded.value = rules.value.length - 1;
  void nextTick(() => targetInput.value?.focus());
}
function removeMapping(index: number) {
  rules.value.splice(index, 1);
  expanded.value = -1;
}
function sourceLabel(path?: string[]) {
  return path
    ? (props.sourceOptions.find((option) => pathText(option.path) === pathText(path))?.label ??
        pathText(path))
    : 'Build with transformations';
}
function pathText(path?: string[]) {
  return (path ?? []).map((s) => s.replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
}
function known(path?: string[]) {
  return props.sourceOptions.some((option) => pathText(option.path) === pathText(path));
}
</script>
<template>
  <fieldset :disabled="disabled" class="mt-3">
    <legend class="fs-6 fw-semibold">Field mappings · {{ rules.length }}</legend>
    <p class="form-text">
      Map identity attributes to the account fields sent for this operation.
      {{
        action === 'create'
          ? 'Include the fields required by the connected application.'
          : action === 'update'
            ? 'Include fields sent when account attributes or entitlements change.'
            : action === 'delete'
              ? 'The connector identifies the account using its existing external ID.'
              : 'Activation and suspension use the connector’s configured behavior.'
      }}
    </p>
    <p v-if="!rules.length" class="text-body-secondary">
      No field mappings for this action. Add a field if the application requires a value; otherwise
      the connector uses its configured operation.
    </p>
    <AttributeMappingCard
      v-for="(rule, index) in rules"
      :key="index"
      :expanded="expanded === index"
      :disabled="disabled"
      @toggle="expanded = expanded === index ? -1 : index"
    >
      <template #summary>
        <strong>{{ rule.target || 'Choose a target account attribute' }}</strong>
        <span class="small text-body-secondary d-block mt-1">
          {{ sourceLabel(rule.sourcePath) }} → {{ rule.target || 'Target account field' }}
          <span v-if="rule.transforms.length"> · {{ rule.transforms.length }} transformations</span>
          <span v-if="rule.required"> · Required</span>
        </span>
      </template>
      <div class="mt-3">
        <AccountAttributeField
          :ref="
            (element) => {
              targetInput = element as InstanceType<typeof AccountAttributeField> | undefined;
            }
          "
          v-model="rule.target"
          label="Target account attribute"
          :options="targetOptions ?? []"
          :disabled="disabled"
        />
        <p class="form-text">
          This is the field written to the connected application. Choose a schema attribute, or
          enter the connector's field name for an attribute outside the schema.
        </p>
        <p v-if="!targetOptions?.length" class="form-text">
          No schema fields are available for this account type. Add or detect attributes under
          Account schema and save the application, or enter a custom target field above.
        </p>
      </div>
      <FormField
        label="Source identity attribute"
        label-class="form-label d-block mt-3 mb-0"
        as="select"
        class="form-select mt-2"
        v-model="rule.sourcePath"
        ><option :value="undefined">None — build with transformations</option>
        <option v-if="rule.sourcePath && !known(rule.sourcePath)" :value="rule.sourcePath">
          {{ pathText(rule.sourcePath) }} (saved source)
        </option>
        <option v-for="option in sourceOptions" :key="pathText(option.path)" :value="option.path">
          {{ option.label }}
        </option></FormField
      >
      <FormField
        label="When the result is missing"
        label-class="form-label d-block mt-3 mb-0"
        as="select"
        class="form-select mt-2"
        v-model="rule.missing"
        ><option value="error">Stop with an error</option>
        <option value="skip">Leave the field unchanged</option>
        <option value="clear">Clear the field</option></FormField
      >
      <label class="form-label d-flex align-items-center mt-3 mb-0"
        ><input v-model="rule.required" class="form-check-input me-2" type="checkbox" /> Required
        for this operation</label
      >
      <TransformPipeline
        v-model="rule.transforms"
        v-model:inputs="rule.inputs"
        :source-free="!rule.sourcePath"
        :input-options="sourceOptions"
        automatic-inputs
        output-label="APPLICATION ACCOUNT FIELD"
        :save-hint="saveHint ?? 'Use Save provisioning policy to save these mappings.'"
        :context="`${rule.sourcePath ? pathText(rule.sourcePath) : 'Identity attributes'} → ${rule.target || 'Application account field'}`"
        :disabled="disabled"
      />
      <button type="button" class="btn text-danger" @click="removeMapping(index)">
        Remove field mapping
      </button>
    </AttributeMappingCard>
    <AppButton @click="addMapping" label="Add field mapping" />
  </fieldset>
</template>
