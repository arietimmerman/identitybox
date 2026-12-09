<script setup lang="ts">
import AppButton from './AppButton.vue';
withDefaults(
  defineProps<{
    busy?: boolean;
    disabled?: boolean;
    saveLabel?: string;
    cancelLabel?: string;
    cancel?: boolean;
  }>(),
  { saveLabel: 'Save changes', cancelLabel: 'Cancel', cancel: true },
);
defineEmits<{ cancel: [] }>();
</script>
<template>
  <div class="d-flex flex-wrap align-items-center justify-content-end gap-3 border-top p-3 mt-3">
    <span v-if="$slots.default" class="small text-body-secondary me-auto" role="status"
      ><slot
    /></span>
    <AppButton
      v-if="cancel"
      :disabled="busy || disabled"
      @click="$emit('cancel')"
      :label="cancelLabel"
    />
    <AppButton
      :disabled="busy || disabled"
      type="submit"
      variant="primary"
      :label="busy ? 'Saving…' : saveLabel"
    />
  </div>
</template>
