<script setup lang="ts">
import FormField from '../../../shared/components/FormField.vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import OwnerSelector from '../../../shared/components/OwnerSelector.vue';
const form = defineModel<{
  name: string;
  description: string;
  status: string;
  ownerIdentityId: string;
  ownerWorkgroupId: string;
}>({ required: true });
defineProps<{ request: ApiRequest; disabled: boolean; platform: boolean }>();
</script>
<template>
  <fieldset class="border rounded p-3 my-3" data-section="general" :disabled="disabled">
    <legend class="float-none w-auto px-2 fs-6 fw-semibold">Application details</legend>
    <p>Define ownership and how this application appears in your directory.</p>
    <FormField label="Name" v-model="form.name" required maxlength="120" />
    <FormField
      label="Description"
      as="textarea"
      v-model="form.description"
      rows="3"
      maxlength="2000"
    />
    <OwnerSelector
      class="my-3"
      v-model:identity-id="form.ownerIdentityId"
      v-model:workgroup-id="form.ownerWorkgroupId"
      :request="request"
      label="Application owner"
      :disabled="disabled"
    />
    <FormField label="Status" as="select" v-model="form.status" :disabled="platform"
      ><option>active</option>
      <option>inactive</option>
      <option>archived</option></FormField
    >
  </fieldset>
</template>
