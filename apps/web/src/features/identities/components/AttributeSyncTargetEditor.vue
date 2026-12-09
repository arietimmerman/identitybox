<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import AttributeMappingSelection from './AttributeMappingSelection.vue';
import IdentitySelector from '../../../shared/components/IdentitySelector.vue';
import TransformPipeline from '../../../shared/components/TransformPipeline.vue';
import type { AttributeMapping } from '../../../../../api/src/modules/applications/connectors/config';
import type { AttributeSyncPolicy } from '../../../../../api/src/contracts/provisioning-policies';
import {
  accountAttributeOptions,
  schemaPath,
  type AccountSchema,
} from '../../../../../api/src/contracts/account-schema';
const props = defineProps<{
  request: ApiRequest;
  identityType: string;
  attribute: string;
  definitions: { key: string; displayName: string }[];
  initialApplicationId?: string;
  initialAccountType?: string;
  initialPath?: string;
  enabledOverride?: boolean;
}>();
const emit = defineEmits<{
  saved: [];
  summary: [value: { applicationName: string; path: string; enabled: boolean }];
}>();
type Configuration = {
  version: number;
  accountTypes: { key: string; label: string }[];
  accountSchema: AccountSchema;
  policies: AttributeSyncPolicy[];
};
const applicationId = ref(props.initialApplicationId ?? '');
const applicationName = ref('Choose application');
const accountType = ref('');
const configuration = ref<Configuration | null>(null);
const rule = ref<AttributeMapping & { enabled: boolean }>(defaultRule());
const required = ref(false);
const busy = ref(false),
  error = ref('');
const previewOpen = ref(false),
  identityId = ref('');
const preview = ref<{ attributes: Record<string, unknown> } | null>(null);
let originalIndex = -1;
let savedDraft = '';
let generation = 0;
function defaultRule(): AttributeMapping & { enabled: boolean } {
  return {
    target: '',
    sourcePath: ['identity', 'attributes', props.attribute],
    enabled: true,
    transforms: [],
    missing: 'skip',
  };
}
const dirty = computed(
  () => !!configuration.value && JSON.stringify([rule.value, required.value]) !== savedDraft,
);
const targetOptions = computed(() =>
  accountAttributeOptions(configuration.value?.accountSchema, accountType.value)
    .filter((field) => field.path[0] === 'attributes')
    .map((field) => ({ label: field.label, value: schemaPath(field.path.slice(1)) })),
);
const sourceOptions = computed(() => [
  ...['id', 'displayName', 'email', 'kind', 'status'].map((key) => ({
    label: key,
    path: ['identity', key],
  })),
  ...props.definitions.map((field) => ({
    label: field.displayName,
    path: ['identity', 'attributes', field.key],
  })),
]);
const policy = computed(() =>
  configuration.value?.policies.find((p) => (p.accountType ?? 'user') === accountType.value),
);
function selectPolicy() {
  const mappings = policy.value?.mappings ?? [];
  originalIndex = props.initialPath
    ? mappings.findIndex((item) => item.target === props.initialPath)
    : -1;
  const existing = originalIndex >= 0 ? mappings[originalIndex] : undefined;
  rule.value = existing ? JSON.parse(JSON.stringify(existing)) : defaultRule();
  required.value = !!existing && !!policy.value?.requiredAttributes?.includes(existing.target);
  savedDraft = JSON.stringify([rule.value, required.value]);
  if (props.enabledOverride !== undefined) rule.value.enabled = props.enabledOverride;
  preview.value = null;
}
watch(
  applicationId,
  async () => {
    const sequence = ++generation;
    configuration.value = null;
    error.value = '';
    if (!applicationId.value) return;
    busy.value = true;
    try {
      const result = await props.request<Configuration>(endpoint());
      if (sequence !== generation) return;
      configuration.value = result;
      accountType.value = result.accountTypes.some((type) => type.key === props.initialAccountType)
        ? props.initialAccountType!
        : (result.accountTypes[0]?.key ?? '');
      selectPolicy();
    } catch (failure) {
      if (sequence === generation)
        error.value = failure instanceof Error ? failure.message : 'Could not load target';
    } finally {
      if (sequence === generation) busy.value = false;
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  generation++;
});
watch(
  () => JSON.stringify([rule.value, required.value, identityId.value, applicationName.value]),
  () => {
    preview.value = null;
    emit('summary', {
      applicationName: applicationName.value,
      path: rule.value.target,
      enabled: rule.value.enabled !== false,
    });
  },
);
watch(
  () => props.enabledOverride,
  (enabled) => {
    if (enabled !== undefined && configuration.value) rule.value.enabled = enabled;
  },
);
function endpoint() {
  return `identity-configuration/types/${encodeURIComponent(props.identityType)}/applications/${applicationId.value}/attribute-sync`;
}
function canLeave() {
  return !busy.value && (!dirty.value || window.confirm('Discard unsaved target changes?'));
}
function changeAccount(event: Event) {
  const input = event.target as HTMLSelectElement;
  if (!canLeave()) {
    input.value = accountType.value;
    return;
  }
  accountType.value = input.value;
  selectPolicy();
}
async function save(remove = false) {
  if (!configuration.value || !accountType.value || busy.value) return false;
  error.value = '';
  const mappings = policy.value?.mappings ?? [];
  if (
    !remove &&
    (!rule.value.target.trim() ||
      mappings.some(
        (other, index) => index !== originalIndex && other.target === rule.value.target,
      ))
  ) {
    error.value = !rule.value.target.trim()
      ? 'Choose a target account attribute.'
      : 'This target field is already mapped. Choose a different target field.';
    return false;
  }
  const rules = mappings.filter((_other, index) => index !== originalIndex);
  if (!remove) rules.splice(originalIndex >= 0 ? originalIndex : rules.length, 0, rule.value);
  const previousTarget = mappings[originalIndex]?.target;
  const requiredAttributes = (policy.value?.requiredAttributes ?? []).filter(
    (target) => target !== previousTarget,
  );
  if (!remove && required.value) requiredAttributes.push(rule.value.target);
  busy.value = true;
  try {
    await props.request(
      endpoint(),
      {
        version: configuration.value.version,
        accountType: accountType.value,
        rules,
        requiredAttributes,
      },
      'PUT',
    );
    // Parent reloads the flow and closes the draft after a successful save.
    savedDraft = JSON.stringify([rule.value, required.value]);
    emit('saved');
    return true;
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : 'Could not save target';
    return false;
  } finally {
    busy.value = false;
  }
}
async function testDraft() {
  if (!identityId.value || busy.value || !rule.value.target.trim()) return;
  busy.value = true;
  error.value = '';
  preview.value = null;
  try {
    preview.value = await props.request(`${endpoint()}/preview`, {
      identityId: identityId.value,
      accountType: accountType.value,
      rules: [rule.value],
    });
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : 'Could not preview target';
  } finally {
    busy.value = false;
  }
}
defineExpose({ canLeave, save, dirty, busy });
</script>
<template>
  <fieldset class="border-0 p-0 m-0" :disabled="busy">
    <AttributeMappingSelection
      v-model:application-id="applicationId"
      v-model:path="rule.target"
      :request="request"
      attribute-label="Target account attribute"
      :options="targetOptions"
      :disabled="busy"
      :application-disabled="dirty || !!initialApplicationId"
      :attribute-disabled="!configuration || !accountType"
      :application-hint="
        configuration && configuration.accountTypes.length > 1
          ? `Account type: ${configuration.accountTypes.find((type) => type.key === accountType)?.label ?? accountType}`
          : undefined
      "
      @select="applicationName = $event.name"
    >
      <template #application-details>
        <label
          v-if="configuration && configuration.accountTypes.length > 1"
          class="form-label d-block my-3"
        >
          Target account type
          <select
            class="form-select"
            :value="accountType"
            :disabled="busy || !!initialApplicationId"
            @change="changeAccount"
          >
            <option v-for="type in configuration.accountTypes" :key="type.key" :value="type.key">
              {{ type.label }}
            </option>
          </select>
        </label>
      </template>
      <template #transformations>
        <TransformPipeline
          compact
          v-model="rule.transforms"
          v-model:inputs="rule.inputs"
          :input-options="sourceOptions"
          :source-free="!rule.sourcePath"
          automatic-inputs
          output-label="APPLICATION ACCOUNT FIELD"
          save-hint="Use Save targets to save these transformations."
          :context="`${attribute} → ${rule.target || 'Target account field'}`"
          :disabled="busy || !configuration || !accountType"
        />
      </template>
    </AttributeMappingSelection>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="busy" class="form-text" role="status">Saving or loading target…</p>
    <template v-if="configuration">
      <p v-if="!accountType" class="form-text">
        This application has no account types compatible with this identity type.
      </p>
      <template v-else>
        <details>
          <summary>Advanced options</summary>
          <p class="form-text">
            Use / for nested properties. Escape / inside a key as ~1 and ~ as ~0.
          </p>
          <FormField label="Source identity attribute" as="select" v-model="rule.sourcePath"
            ><option :value="undefined">None — build with transformations</option>
            <option
              v-if="
                rule.sourcePath &&
                !sourceOptions.some(
                  (option) => JSON.stringify(option.path) === JSON.stringify(rule.sourcePath),
                )
              "
              :value="rule.sourcePath"
            >
              {{ rule.sourcePath.join('/') }} (saved source)
            </option>
            <option
              v-for="option in sourceOptions"
              :key="JSON.stringify(option.path)"
              :value="option.path"
            >
              {{ option.label }}
            </option></FormField
          >
          <FormField label="When the result is missing" as="select" v-model="rule.missing"
            ><option value="skip">Leave the field unchanged</option>
            <option value="clear">Clear the field</option>
            <option value="error">Stop with an error</option></FormField
          >
          <label class="form-check my-3"
            ><input v-model="required" class="form-check-input" type="checkbox" /><span
              class="form-check-label"
              >Required target field</span
            ></label
          >
        </details>
        <AppButton
          :disabled="busy || !rule.target"
          @click="previewOpen = !previewOpen"
          label="Test with identity"
        />
        <div v-if="previewOpen" class="border rounded p-3 bg-body-tertiary my-3">
          <h3 class="fs-5">Test this target</h3>
          <p class="form-text">
            Tests your current draft without saving or updating accounts. Available while sync is
            off.
          </p>
          <IdentitySelector
            v-model="identityId"
            :request="request"
            :identity-type="identityType"
            label="Preview identity"
            :disabled="busy"
          />
          <AppButton
            :disabled="busy || !identityId"
            @click="testDraft"
            class="mt-3"
            variant="primary"
            label="Run test"
          />
          <div v-if="preview" role="status">
            <h3 class="fs-5 mt-3">Result</h3>
            <pre class="bg-body-tertiary rounded p-3 small text-break overflow-auto">{{
              JSON.stringify(preview.attributes, null, 2)
            }}</pre>
          </div>
        </div>
        <p class="form-text">
          Sync updates this field on existing linked accounts. An Update provisioning policy for the
          same field takes precedence.
        </p>
        <AppButton
          v-if="initialPath"
          :disabled="busy"
          @click="save(true)"
          class="my-3"
          variant="outline-danger"
          label="Remove target"
        />
      </template>
    </template>
  </fieldset>
</template>
