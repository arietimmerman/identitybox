<script setup lang="ts">
import FormField from '../../../shared/components/FormField.vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import OwnerSelector from '../../../shared/components/OwnerSelector.vue';
const form = defineModel<{
  name: string;
  description: string;
  kind: string;
  status: string;
  ownerIdentityId: string;
  ownerWorkgroupId: string;
}>({ required: true });
defineProps<{ request: ApiRequest; disabled: boolean }>();
</script>
<template>
  <section data-role-tab="general" class="row g-3">
    <div class="col-12">
      <h3 class="fs-6 mb-2">General information</h3>
      <p>Give this role a clear name and describe who it is for.</p>
    </div>
    <label class="col-12"
      >Role name <span class="text-body-secondary fw-normal">(required)</span
      ><input
        class="form-control"
        v-model="form.name"
        required
        maxlength="120"
        placeholder="For example, Finance analyst"
        autocomplete="off"
    /></label>
    <label class="col-12"
      >Description <span class="text-body-secondary fw-normal">(optional)</span
      ><textarea
        class="form-control"
        v-model="form.description"
        rows="3"
        maxlength="2000"
        placeholder="Describe the purpose of this role and the access it provides."
      ></textarea>
    </label>
    <label class="col-md-6 form-label d-block mb-0"
      >Role type<select class="form-select" v-model="form.kind">
        <option value="business">Business</option>
        <option value="technical">Technical</option></select
      ><small class="d-block text-body-secondary mt-1"
        >Business roles describe a job function; technical roles group application access.</small
      ></label
    >
    <FormField
      label="Status"
      label-class="col-md-6 form-label d-block mb-0"
      as="select"
      v-model="form.status"
      ><option value="active">Active</option>
      <option value="inactive">Inactive</option>
      <option value="archived">Archived</option></FormField
    >
    <div class="col-12 border-top pt-3">
      <div class="mb-3">
        <h3 class="fs-6 mb-2">Ownership</h3>
        <p>Choose the identity or workgroup responsible for this role.</p>
      </div>
      <OwnerSelector
        v-model:identity-id="form.ownerIdentityId"
        v-model:workgroup-id="form.ownerWorkgroupId"
        :request="request"
        label="Role owner"
        :disabled="disabled"
      />
    </div>
  </section>
</template>
