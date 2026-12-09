<script setup lang="ts">
import type { WebServicesConfig } from '../../../../../api/src/modules/applications/connectors/remote-config';
defineProps<{ disabled: boolean }>();
const model = defineModel<WebServicesConfig>({ required: true });
function patch(value: Record<string, unknown>) {
  model.value = {
    ...model.value,
    protocol: {
      ...model.value.protocol!,
      ...value,
    } as WebServicesConfig['protocol'],
  };
}
</script>
<template>
  <fieldset :disabled="disabled">
    <legend>Resources</legend>
    <template v-if="model.protocol?.type === 'scim'">
      <label class="form-label d-block mt-3 mb-0"
        >Users path<input
          class="form-control"
          :value="model.protocol.usersPath"
          @input="patch({ usersPath: ($event.target as HTMLInputElement).value })"
          required
      /></label>
      <label class="form-label d-block mt-3 mb-0"
        ><input
          class="form-check-input me-2"
          type="checkbox"
          :checked="model.protocol.aggregateGroups"
          @change="
            patch({
              aggregateGroups: ($event.target as HTMLInputElement).checked,
            })
          "
        />
        Import groups and direct memberships</label
      >
      <label class="form-label d-block mt-3 mb-0"
        >Groups path<input
          class="form-control"
          :value="model.protocol.groupsPath"
          @input="patch({ groupsPath: ($event.target as HTMLInputElement).value })"
          required
      /></label>
      <label class="form-label d-block mt-3 mb-0"
        >Page size<input
          class="form-control"
          :value="model.protocol.pageSize"
          @input="
            patch({
              pageSize: Number(($event.target as HTMLInputElement).value),
            })
          "
          type="number"
          min="1"
          max="1000"
          required
      /></label>
      <p class="form-text">
        SCIM operations use Users and Groups, including POST creation and PATCH updates and account
        activation.
      </p>
    </template>
    <template v-else-if="model.protocol?.type === 'entra'">
      <label class="form-label d-block mt-3 mb-0"
        >Additional user properties (comma separated)<input
          class="form-control"
          :value="model.protocol.userProperties.join(',')"
          @change="
            patch({
              userProperties: ($event.target as HTMLInputElement).value
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            })
          "
      /></label>
      <label class="form-label d-block mt-3 mb-0"
        >Additional group properties (comma separated)<input
          class="form-control"
          :value="model.protocol.groupProperties.join(',')"
          @change="
            patch({
              groupProperties: ($event.target as HTMLInputElement).value
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            })
          "
      /></label>
      <p class="form-text">
        The connector imports users, groups and direct memberships. Configure approved Graph
        permissions for the operations you enable.
      </p>
    </template>
  </fieldset>
</template>
