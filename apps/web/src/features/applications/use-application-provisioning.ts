import { connectorManifest } from '../../../../api/src/modules/applications/connectors/definitions/catalog';
import { computed, ref, type Ref } from 'vue';
import type { ApiRequest } from '../../shared/api/api-client';
import type { Application } from './application';
import {
  emptyPolicyConfiguration,
  type PolicyConfiguration,
  defaultAccountType,
  type AccountPolicy,
} from '../../../../api/src/contracts/provisioning-policies';
import { objectTypes } from '../../../../api/src/contracts/application-object-types';
import { accountAttributeOptions, schemaPath } from '../../../../api/src/contracts/account-schema';
import { accountActions } from '../../../../api/src/contracts/connector-configuration';
import type { RecordedProvisioningOrigin } from '../../../../api/src/modules/provisioning/provisioning-origin';
import type { AttributeMapping } from '../../../../api/src/modules/applications/connectors/config';
import type { ProvisioningPolicy } from './provisioning-policy';

export function useApplicationProvisioning(
  request: ApiRequest,
  selected: Ref<Application | null>,
  identityTypes: Ref<{ key: string; displayName: string }[]>,
  notice: Ref<string>,
  perform: (work: () => Promise<void>) => Promise<unknown>,
) {
  function currentApplication() {
    if (!selected.value) throw new Error('Select an application');
    return selected.value;
  }
  type ProvisionOperation = {
    origin?: RecordedProvisioningOrigin;
    fulfillment?: string;
    id: string;
    action: string;
    status: string;
    error: string | null;
    attempts: number;
    createdAt: string;
  };
  const provisionActions = accountActions;
  const savedConfiguration = ref<PolicyConfiguration>(emptyPolicyConfiguration());
  const policyDrafts = ref<ProvisioningPolicy[]>([]);
  const selectedPolicyIndex = ref(0);
  const provisioningDefaultAccountType = ref('user');
  const provisioningPolicy = ref<ProvisioningPolicy>(emptyProvisioningPolicy()),
    provisioningVersion = ref(0),
    provisioningOperations = ref<ProvisionOperation[]>([]);
  const provisioningAttributes = ref<{ key: string; displayName: string }[]>([]);
  function emptyProvisioningPolicy(accountType = 'user'): ProvisioningPolicy {
    return {
      enabled: false,
      accountType,
      mappings: { create: [], update: [], enable: [], disable: [], delete: [] },
    };
  }
  let provisioningApplicationId = '';
  function syncPolicyTypes(preferredType = provisioningPolicy.value.accountType) {
    const drafts = new Map(policyDrafts.value.map((policy) => [policy.accountType, policy]));
    policyDrafts.value = objectTypes(currentApplication().connectorConfig).accounts.map(
      (type) => drafts.get(type.key) ?? emptyProvisioningPolicy(type.key),
    );
    const preferredIndex = policyDrafts.value.findIndex(
      (policy) => policy.accountType === preferredType,
    );
    selectedPolicyIndex.value = preferredIndex >= 0 ? preferredIndex : 0;
    provisioningPolicy.value = policyDrafts.value[selectedPolicyIndex.value]!;
  }
  async function loadProvisioning() {
    const appId = currentApplication().id;
    const previousType =
      provisioningApplicationId === appId ? provisioningPolicy.value.accountType : undefined;
    const result = await request<{ policy: PolicyConfiguration; version: number }>(
      `applications/${currentApplication().id}/provisioning/policy`,
    );
    provisioningDefaultAccountType.value = defaultAccountType(result.policy);
    savedConfiguration.value = result.policy;
    policyDrafts.value = result.policy.accountPolicies.map(policyDraft);
    syncPolicyTypes(previousType ?? provisioningDefaultAccountType.value);
    provisioningApplicationId = appId;
    provisioningVersion.value = result.version;
    await loadProvisioningAttributes('');
    provisioningOperations.value = await request<ProvisionOperation[]>(
      `applications/${currentApplication().id}/provisioning/operations`,
    );
  }
  function policyDraft(saved: AccountPolicy): ProvisioningPolicy {
    const mappings = Object.fromEntries(
      provisionActions.map((action) => [
        action,
        (saved.mappings?.[action] ?? []).map((rule: AttributeMapping) => ({
          ...rule,
          required: (saved.requiredAttributes?.[action] ?? []).includes(rule.target),
        })),
      ]),
    ) as ProvisioningPolicy['mappings'];
    return {
      enabled: saved.enabled === true,
      accountType: saved.accountType,
      mappings,
    };
  }
  function selectPolicy(index: number) {
    if (index === selectedPolicyIndex.value) return;
    policyDrafts.value[selectedPolicyIndex.value] = provisioningPolicy.value;
    selectedPolicyIndex.value = index;
    provisioningPolicy.value = policyDrafts.value[index]!;
  }
  let provisioningAttributeRequest = 0;
  async function loadProvisioningAttributes(type: string) {
    const generation = ++provisioningAttributeRequest;
    provisioningAttributes.value = [];
    const types = type ? [type] : identityTypes.value.map((item) => item.key);
    const results = await Promise.all(
      types.map((key) =>
        request<{ key: string; displayName: string }[]>(
          `identity-configuration/types/${encodeURIComponent(key)}/attributes`,
        ),
      ),
    );
    if (generation !== provisioningAttributeRequest) return;
    provisioningAttributes.value = [
      ...new Map(results.flat().map((attribute) => [attribute.key, attribute])).values(),
    ].sort((a, b) => a.displayName.localeCompare(b.displayName));
  }
  const provisioningSourceOptions = computed(() => [
    ...provisioningAttributes.value.map((attribute) => ({
      label: attribute.displayName + ' (' + attribute.key + ')',
      path: ['identity', 'attributes', attribute.key],
    })),
    ...Object.entries({
      id: 'Identity ID',
      displayName: 'Display name',
      email: 'Email',
      kind: 'Identity type',
      status: 'Status',
    }).map(([key, label]) => ({ label: label + ' · core field', path: ['identity', key] })),
  ]);
  async function saveProvisioning() {
    await perform(async () => {
      const policies = policyDrafts.value.map((draft) => {
        const mappings = Object.fromEntries(
          provisionActions.map((action) => [
            action,
            draft.mappings[action].map(({ required: _required, ...rule }) => rule),
          ]),
        );
        const requiredAttributes = Object.fromEntries(
          provisionActions.map((action) => [
            action,
            draft.mappings[action]
              .filter((rule) => rule.required && rule.target.trim())
              .map((rule) => rule.target.trim()),
          ]),
        );
        return {
          enabled: draft.enabled,
          accountType: draft.accountType,
          mappings,
          requiredAttributes,
        };
      });
      const policy = {
        ...savedConfiguration.value,
        accountPolicies: policies,
        defaultAccountType: provisioningDefaultAccountType.value,
      };
      const result = await request<{ policy: PolicyConfiguration; version: number }>(
        `applications/${currentApplication().id}/provisioning/policy`,
        { policy, version: provisioningVersion.value },
        'PUT',
      );
      provisioningVersion.value = result.version;
      if (selected.value) selected.value = { ...selected.value, version: result.version };
      await loadProvisioning();
      notice.value = 'Provisioning policy saved.';
    });
  }
  async function retryProvisioning(id: string) {
    await perform(async () => {
      await request(
        `applications/${currentApplication().id}/provisioning/operations/${id}/retry`,
        {},
        'POST',
      );
      await loadProvisioning();
    });
  }
  const provisioningTargetOptions = computed(() => {
    const nested =
      !!selected.value?.connectorType &&
      connectorManifest(selected.value.connectorType).nestedAccountMappings === true;
    return accountAttributeOptions(
      selected.value?.accountSchema,
      provisioningPolicy.value.accountType,
    )
      .filter(
        (field) =>
          field.path[0] === 'attributes' &&
          (nested ? field.path.length >= 2 : field.path.length === 2),
      )
      .map((field) => ({
        value: nested ? schemaPath(field.path.slice(1)) : field.path[1],
        label: field.label,
      }));
  });

  return {
    policyDrafts,
    selectedPolicyIndex,
    provisioningDefaultAccountType,
    provisioningPolicy,
    provisioningVersion,
    provisioningOperations,
    syncPolicyTypes,
    loadProvisioning,
    selectPolicy,
    provisioningSourceOptions,
    saveProvisioning,
    retryProvisioning,
    provisioningTargetOptions,
  };
}
