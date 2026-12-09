<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import IdentitySelector from '../../../shared/components/IdentitySelector.vue';
import { computed, ref, watch } from 'vue';
import {
  accountActions,
  operationLabels,
} from '../../../../../api/src/contracts/connector-configuration';
import type { ApplicationObjectType } from '../../../../../api/src/contracts/application-object-types';
import type { ProvisionAction, ProvisioningPolicy } from '../provisioning-policy';
import AccountOperationMappings from './AccountOperationMappings.vue';
const props = defineProps<{
  applicationId?: string;
  request?: <T>(path: string, body?: unknown, method?: string) => Promise<T>;
  accountTypes: ApplicationObjectType[];
  sourceOptions: { label: string; path: string[] }[];
  targetOptions: { value: string; label: string }[];
  actionStates: Record<ProvisionAction, string>;
  connectionReady: boolean;
  entra: boolean;
  disabled: boolean;
}>();
const policy = defineModel<ProvisioningPolicy>({ required: true });
const emit = defineEmits<{ connection: []; save: [] }>();
const action = ref<ProvisionAction>('update');
const accountType = computed(() =>
  props.accountTypes.find((type) => type.key === policy.value.accountType),
);
const descriptions: Record<ProvisionAction, string> = {
  create: 'Fields sent when access provisioning needs to create an account.',
  update:
    'Fields sent when an existing account changes, including attribute sync and entitlement changes.',
  enable: 'Fields sent when an existing account is activated.',
  disable: 'Fields sent when an existing account is suspended.',
  delete: 'Fields sent when an account is permanently removed.',
};
const previewIdentityId = ref(''),
  previewError = ref(''),
  previewBusy = ref(false);
const preview = ref<{
  selection: string;
  account: { username: string } | null;
  supported: boolean;
  enabled: boolean;
  canCreate: boolean;
  intendedEntitlements: number;
  missingAttributes: string[];
  attributes: Record<string, unknown>;
} | null>(null);
watch(
  () => JSON.stringify([policy.value, action.value, previewIdentityId.value]),
  () => {
    preview.value = null;
  },
);
async function runPreview() {
  if (!props.request || !props.applicationId) return;
  previewBusy.value = true;
  previewError.value = '';
  preview.value = null;
  try {
    preview.value = await props.request(
      `applications/${props.applicationId}/provisioning/preview`,
      {
        identityId: previewIdentityId.value,
        policy: {
          enabled: policy.value.enabled,
          accountType: policy.value.accountType,
          mappings: Object.fromEntries(
            accountActions.map((key) => [
              key,
              policy.value.mappings[key].map(({ required: _required, ...rule }) => rule),
            ]),
          ),
          requiredAttributes: Object.fromEntries(
            accountActions.map((key) => [
              key,
              policy.value.mappings[key].filter((rule) => rule.required).map((rule) => rule.target),
            ]),
          ),
        },
        action: action.value,
      },
      'POST',
    );
  } catch (e) {
    previewError.value = e instanceof Error ? e.message : 'Preview failed';
  } finally {
    previewBusy.value = false;
  }
}
</script>
<template>
  <div class="mb-3">
    <h3 class="fs-5">
      {{
        accountTypes.length > 1
          ? `${accountType?.label ?? policy.accountType} provisioning`
          : 'Account provisioning'
      }}
    </h3>
    <p v-if="accountTypes.length > 1" class="form-text">
      Roles and entitlements determine the required account type. This policy configures the fields
      sent for that account type, using attributes from the selected identity.
    </p>
    <p class="form-text">
      Configure attribute sync beside <a href="#identity-configuration">identity attributes</a>.
      Configure status transitions in <a href="#lifecycle">Lifecycle administration</a>.
    </p>
  </div>
  <div class="row g-4 align-items-start">
    <div class="col-12 col-xl-4">
      <nav class="list-group" aria-label="Provisioning actions">
        <button
          v-for="item in accountActions"
          :key="item"
          type="button"
          class="list-group-item list-group-item-action text-start p-3"
          :class="{ active: action === item }"
          :aria-current="action === item ? 'true' : undefined"
          :data-policy-action="item"
          :disabled="disabled"
          @click="action = item"
        >
          <span class="d-block fw-semibold">{{ operationLabels[item] }}</span>
          <small
            >{{ policy.mappings[item].length }} field mappings · {{ actionStates[item] }}</small
          >
        </button>
      </nav>
    </div>
    <div class="col-12 col-xl-8">
      <section class="card p-3 p-md-4" aria-label="Provisioning action settings">
        <h4 class="fs-5">
          {{ operationLabels[action] }}
        </h4>
        <p v-if="action === 'update'" class="form-text">
          Target:
          {{ accountTypes.length > 1 ? (accountType?.label ?? policy.accountType) : 'Linked' }}
          accounts in this application. Add a mapping, choose the target account attribute, then
          choose its source identity attribute. Configure outgoing attribute sync beside identity
          attributes. Preview these provisioning mappings below before saving.
        </p>
        <div class="d-flex flex-wrap justify-content-between gap-2 mt-3">
          <p class="mb-0">{{ descriptions[action] }}</p>
          <span class="small text-body-secondary">Connection: {{ actionStates[action] }}</span>
        </div>
        <p v-if="actionStates[action] !== 'Enabled'" class="form-text">
          Configure this action on the Operations or Account schema tab before using it.
          <AppButton
            :disabled="disabled"
            @click="emit('connection')"
            class="btn-sm"
            variant="link"
            label="Open operations"
          />
        </p>
        <p v-if="entra && action === 'create'" class="form-text">
          Microsoft Graph commonly requires userPrincipalName, displayName, mailNickname,
          accountEnabled and passwordProfile. Configure the fields required by your directory.
        </p>
        <AccountOperationMappings
          :key="action"
          :action="action"
          v-model="policy.mappings[action]"
          :source-options="sourceOptions"
          :target-options="targetOptions"
          :disabled="disabled"
        />
      </section>
    </div>
  </div>
  <div class="border-top pt-3 mt-4">
    <p v-if="!connectionReady" class="form-text">
      Set up a write-back connection before enabling automatic provisioning. You can save your
      policy as a draft.
      <AppButton
        :disabled="disabled"
        @click="emit('connection')"
        class="btn-sm"
        variant="link"
        label="Open operations"
      />
    </p>
    <label class="form-check form-switch mb-2">
      <input
        v-model="policy.enabled"
        type="checkbox"
        role="switch"
        class="form-check-input"
        :disabled="disabled || (!policy.enabled && !connectionReady)"
      />
      <span class="form-check-label"
        >Automatic provisioning {{ policy.enabled ? 'enabled' : 'disabled' }}</span
      >
    </label>
    <p class="form-text">
      {{
        policy.enabled
          ? 'Saving enables this policy for background provisioning.'
          : 'Save a draft while you configure the policy, then enable it when ready.'
      }}
    </p>
    <div class="d-flex flex-wrap align-items-center justify-content-between gap-3">
      <span class="form-text">All action field mappings are saved together.</span>
      <AppButton
        :disabled="disabled"
        @click="emit('save')"
        variant="primary"
        :label="disabled ? 'Saving…' : 'Save provisioning policies'"
      />
    </div>
  </div>
  <details v-if="applicationId && request" class="border rounded p-3 my-3">
    <summary>Preview provisioning</summary>
    <p class="form-text">
      Uses the draft policy and saved connection. This preview sends no provisioning requests.
    </p>
    <IdentitySelector v-model="previewIdentityId" :request="request" label="Preview identity" />
    <FormField label="Action" as="select" v-model="action"
      ><option v-for="key in accountActions" :key="key" :value="key">
        {{ operationLabels[key] }}
      </option></FormField
    >
    <AppButton
      :disabled="disabled || previewBusy || !previewIdentityId"
      @click="runPreview"
      class="my-3"
      variant="outline-primary"
      :label="previewBusy ? 'Previewing…' : 'Preview'"
    />
    <p v-if="previewError" class="alert alert-danger">{{ previewError }}</p>
    <div v-if="preview" role="status">
      <p>
        Account:
        {{
          preview.account?.username ??
          (preview.selection === 'needs_account'
            ? 'Explicit selection required'
            : 'No linked account')
        }}.
      </p>
      <p>
        {{ preview.intendedEntitlements }} intended entitlements.
        {{
          preview.canCreate
            ? 'Creation is permitted when fulfillment needs this account.'
            : 'This preview does not authorize account creation.'
        }}
      </p>
      <p v-if="!preview.supported" class="alert alert-warning">
        This operation needs manual fulfillment or connector configuration.
      </p>
      <p v-if="preview.missingAttributes.length" class="alert alert-warning">
        Missing required fields: {{ preview.missingAttributes.join(', ') }}
      </p>
      <dl>
        <template v-for="(value, key) in preview.attributes" :key="key"
          ><dt>{{ key }}</dt>
          <dd class="text-break">
            {{ typeof value === 'object' ? JSON.stringify(value) : value }}
          </dd></template
        >
      </dl>
    </div>
  </details>
</template>
