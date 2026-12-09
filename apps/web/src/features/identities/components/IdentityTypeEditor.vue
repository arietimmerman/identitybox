<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import { watch } from 'vue';
type Category = 'person' | 'workload' | 'device' | 'other';
const typeForm = defineModel<{
  key: string;
  displayName: string;
  description: string;
  category: Category;
  requireOwner: boolean;
}>({ required: true });
watch(
  () => typeForm.value.category,
  (category) => {
    if (category === 'person') typeForm.value.requireOwner = false;
  },
);
defineProps<{ disabled: boolean; existing: boolean }>();
const emit = defineEmits<{ template: [category: Category] }>();
</script>
<template>
  <fieldset class="border-0 p-0 m-0" :disabled="disabled">
    <div v-if="!existing" class="d-flex gap-2 my-3">
      <button
        v-for="category in ['person', 'workload', 'device', 'other'] as const"
        :key="category"
        type="button"
        class="btn btn-outline-secondary"
        @click="emit('template', category)"
      >
        {{ category }} template
      </button>
    </div>
    <FormField label="Category" as="select" v-model="typeForm.category"
      ><option value="person">Person</option>
      <option value="workload">Workload</option>
      <option value="device">Device</option>
      <option value="other">Other</option></FormField
    >
    <label v-if="typeForm.category !== 'person'" class="form-check my-3"
      ><input class="form-check-input" type="checkbox" v-model="typeForm.requireOwner" />Require an
      accountable person or workgroup</label
    >
    <p v-if="typeForm.category === 'person'" class="form-text">
      People have a manager, who must be another human identity. An unknown or absent manager is
      allowed.
    </p>
    <p v-else class="form-text">
      Non-human identities can be owned by a person or workgroup. Ownership does not grant access.
    </p>
    <FormField
      label="Type key"
      v-model="typeForm.key"
      :disabled="!!existing"
      required
      pattern="[a-z][a-z0-9_\-]{0,63}"
      maxlength="64"
      placeholder="contingent-worker"
    />
    <FormField
      label="Display name"
      v-model="typeForm.displayName"
      required
      maxlength="120"
      placeholder="Contingent worker"
    />
    <FormField label="Description" as="textarea" v-model="typeForm.description" maxlength="2000" />
    <p class="form-text">
      Manage status keys and account actions in
      <a href="#lifecycle">Lifecycle administration</a>.
    </p>
    <AppButton
      type="submit"
      variant="primary"
      :label="existing ? 'Save settings' : 'Create identity type'"
    />
  </fieldset>
</template>
