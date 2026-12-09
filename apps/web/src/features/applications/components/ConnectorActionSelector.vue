<script setup lang="ts">
import FormField from '../../../shared/components/FormField.vue';
import { operationLabels } from '../../../../../api/src/contracts/connector-configuration';
import type { RemoteAction } from '../../../../../api/src/modules/applications/connectors/remote-config';
defineProps<{ actions: readonly RemoteAction[]; disabled?: boolean }>();
const model = defineModel<RemoteAction>({ required: true });
</script>
<template>
  <FormField
    label="Operation"
    label-class="form-label d-block mb-0"
    as="select"
    class="form-select mt-2"
    v-model="model"
    :disabled="disabled"
    ><option v-for="action in actions" :key="action" :value="action">
      {{ operationLabels[action] }}
    </option></FormField
  >
</template>
