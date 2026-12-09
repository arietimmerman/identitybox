<script setup lang="ts">
import { nextTick } from 'vue';
import type { ApplicationObjectType } from '../../../../../api/src/contracts/application-object-types';
import type { ProvisioningPolicy } from '../provisioning-policy';
const props = defineProps<{
  policies: ProvisioningPolicy[];
  accountTypes: ApplicationObjectType[];
  defaultAccountType: string;
  disabled: boolean;
}>();
const selected = defineModel<number>({ required: true });
function status(policy: ProvisioningPolicy) {
  if (policy.enabled) return 'Enabled';
  return Object.values(policy.mappings).some((rules) => rules.length)
    ? 'Disabled'
    : 'Not configured';
}
function navigate(event: KeyboardEvent, index: number) {
  let next: number;
  switch (event.key) {
    case 'ArrowRight':
      next = (index + 1) % props.policies.length;
      break;
    case 'ArrowLeft':
      next = (index - 1 + props.policies.length) % props.policies.length;
      break;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = props.policies.length - 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  selected.value = next;
  void nextTick(() =>
    document
      .getElementById(`provisioning-policy-tab-${props.policies[next]!.accountType}`)
      ?.focus(),
  );
}
</script>
<template>
  <div class="nav nav-tabs flex-wrap mb-4" role="tablist" aria-label="Account type policies">
    <button
      v-for="(policy, index) in policies"
      :key="policy.accountType"
      type="button"
      role="tab"
      class="nav-link text-start text-break py-3"
      :id="`provisioning-policy-tab-${policy.accountType}`"
      :class="{ active: selected === index }"
      :aria-selected="selected === index"
      aria-controls="provisioning-policy-panel"
      :tabindex="selected === index ? 0 : -1"
      :disabled="disabled"
      @click="selected = index"
      @keydown="navigate($event, index)"
    >
      <span class="d-block fw-semibold">
        {{
          accountTypes.find((type) => type.key === policy.accountType)?.label ?? policy.accountType
        }}
        <span
          v-if="policy.accountType === defaultAccountType"
          class="badge text-bg-light border ms-2"
          >Default</span
        >
      </span>
      <small
        class="d-block mt-1"
        :class="policy.enabled && selected !== index ? 'text-success' : 'text-body-secondary'"
        >{{ status(policy) }}</small
      >
    </button>
  </div>
</template>
