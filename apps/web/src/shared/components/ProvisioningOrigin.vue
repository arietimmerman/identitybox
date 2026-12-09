<script setup lang="ts">
import type { RecordedProvisioningOrigin } from '../../../../api/src/modules/provisioning/provisioning-origin';
defineProps<{ origin?: RecordedProvisioningOrigin }>();
</script>

<template>
  <details v-if="origin">
    <summary>{{ origin.reason }}</summary>
    <dl class="mb-0 small">
      <dt>Source</dt>
      <dd>{{ origin.type.replaceAll('_', ' ') }}</dd>
      <dt>Reference</dt>
      <dd>{{ origin.sourceId }}</dd>
      <template v-if="origin.sourceVersion !== undefined"
        ><dt>Source version</dt>
        <dd>{{ origin.sourceVersion }}</dd></template
      >
      <template v-if="origin.actor"
        ><dt>Initiated by</dt>
        <dd>{{ origin.actor }}</dd></template
      >
      <template v-if="origin.correlationId"
        ><dt>Correlation ID</dt>
        <dd>{{ origin.correlationId }}</dd></template
      >
      <template v-if="origin.assignmentIds?.length"
        ><dt>Assignments</dt>
        <dd>{{ origin.assignmentIds.join(', ') }}</dd></template
      >
      <template v-if="origin.accountId"
        ><dt>Source account</dt>
        <dd>{{ origin.accountId }}</dd></template
      >
    </dl>
  </details>
  <span v-else>Original cause was not recorded</span>
</template>
