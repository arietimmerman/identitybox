<script setup lang="ts">
import FormField from '../../../shared/components/FormField.vue';
import CredentialReferencePicker from '../../../shared/components/CredentialReferencePicker.vue';
defineProps<{ existing: boolean; label: string; multiline?: boolean; help?: string }>();
const secret = defineModel<string>('secret', { required: true });
const credentialSource = defineModel<string>('credentialSource', { required: true });
const credentialReference = defineModel<{ provider: string; secret: string }>(
  'credentialReference',
  { required: true },
);
</script>
<template>
  <FormField
    label="Credential storage"
    label-class="form-label d-block mt-3 mb-0"
    as="select"
    class="form-select mt-2"
    v-model="credentialSource"
    ><option v-if="existing" value="keep">Keep current credential</option>
    <option value="local">Encrypted in Limosa Identitybox</option>
    <option value="external">External secret provider</option></FormField
  >
  <template v-if="credentialSource === 'external'">
    <CredentialReferencePicker v-model="credentialReference" />
  </template>
  <label class="form-label d-block mt-3 mb-0" v-if="credentialSource === 'local'"
    >{{ label }} {{ existing ? '(leave blank to keep existing)' : ''
    }}<textarea
      v-if="multiline"
      class="form-control font-monospace"
      v-model="secret"
      :required="!existing"
      rows="5"
      spellcheck="false"
      autocomplete="off" /><input
      v-else
      class="form-control"
      v-model="secret"
      type="password"
      :required="!existing"
      autocomplete="new-password"
  /></label>
  <p v-if="help && credentialSource !== 'keep'" class="form-text">{{ help }}</p>
</template>
