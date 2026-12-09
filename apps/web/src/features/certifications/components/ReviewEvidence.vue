<script setup lang="ts">
import type { Item } from '../certification';
defineProps<{ item: Item; isAdmin?: boolean }>();
const date = (value: string | null | undefined) => (value ? new Date(value).toLocaleString() : '—');
</script>
<template>
  <details class="my-3">
    <summary>Assignment provenance and validity</summary>
    <p>
      Granted by {{ item.snapshot.source }}. {{ item.snapshot.reason }}
      <span v-if="item.snapshot.validUntil">Expires {{ date(item.snapshot.validUntil) }}.</span>
    </p>
  </details>
  <details class="my-3">
    <summary>Observed access at launch</summary>
    <p v-if="!item.snapshot.observations.length">No linked accounts were observed.</p>
    <div v-for="account in item.snapshot.observations" :key="account.account_id">
      <strong>{{ account.username }}</strong> · Last observed
      {{ date(account.last_observed_at) }}
      <ul>
        <li v-for="entry in account.entitlements" :key="entry.id">
          {{ item.snapshot.entitlements.find((e) => e.id === entry.id)?.name || entry.id }}
          · {{ date(entry.observedAt) }}
        </li>
      </ul>
    </div>
  </details>
  <template v-if="item.decision === 'revoke'"
    ><h3 class="fs-6 mt-4">Remediation</h3>
    <p v-if="!item.operations.length">No application changes required.</p>
    <div v-for="op in item.operations" :key="op.id">
      <p>
        <strong
          >{{
            item.snapshot.entitlements.find((e) => e.application_id === op.applicationId)
              ?.application_name || 'Application operation'
          }}
          · {{ op.fulfillment.replaceAll('_', ' ') }}</strong
        >
        {{ op.error }}
      </p>
      <p v-if="op.expectations?.some((e) => e.present)">
        Access remains for entitlements supplied by other valid grants.
      </p>
      <p v-if="op.verifiedAt">Source verification: {{ date(op.verifiedAt) }}</p>
    </div>
    <a :href="isAdmin ? '#fulfillment-admin' : '#fulfillment'">Open access fulfillment</a></template
  >
</template>
