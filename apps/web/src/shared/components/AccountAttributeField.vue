<script setup lang="ts">
import AccountAttributeInput from './AccountAttributeInput.vue';
import { ref } from 'vue';
defineProps<{
  label: string;
  options: { label: string; value: string }[];
  disabled?: boolean;
}>();
const model = defineModel<string>({ required: true });
const input = ref<InstanceType<typeof AccountAttributeInput>>();
defineExpose({ focus: () => input.value?.focus() });
</script>

<template>
  <label class="form-label d-block my-3">
    {{ label }}
    <AccountAttributeInput
      ref="input"
      v-model="model"
      :options="options"
      :disabled="disabled"
      required
      placeholder="Choose an attribute or enter a custom field"
    />
  </label>
</template>
