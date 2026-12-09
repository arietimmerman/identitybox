<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { ApiRequest } from '../../../shared/api/api-client';
import type { AccountSchema } from '../../../../../api/src/contracts/account-schema';
import AppDialog from '../../../shared/components/AppDialog.vue';
import ApplicationSelector from '../../../shared/components/ApplicationSelector.vue';
import AccountAttributeField from '../../../shared/components/AccountAttributeField.vue';
type Application = { id: string; name: string; accountSchema?: AccountSchema };
const props = defineProps<{
  request: ApiRequest;
  attributeLabel: string;
  options: { label: string; value: string }[];
  disabled?: boolean;
  applicationDisabled?: boolean;
  attributeDisabled?: boolean;
  applicationHint?: string;
}>();
const applicationId = defineModel<string>('applicationId', { required: true });
const path = defineModel<string>('path', { required: true });
const emit = defineEmits<{ select: [application: Application] }>();
const panel = ref<'application' | 'attribute' | null>(null);
const selected = ref<Application>();
const error = ref('');
const fieldLabel = computed(
  () => props.options.find((option) => option.value === path.value)?.label ?? path.value,
);
let generation = 0;
watch(
  applicationId,
  async (id) => {
    const sequence = ++generation;
    error.value = '';
    if (!id) {
      selected.value = undefined;
      return;
    }
    if (selected.value?.id === id) return;
    selected.value = undefined;
    try {
      const application = await props.request<Application>(
        `applications/${encodeURIComponent(id)}`,
      );
      if (sequence !== generation) return;
      remember(application);
    } catch (failure) {
      if (sequence === generation)
        error.value = failure instanceof Error ? failure.message : 'Could not load application';
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  generation++;
});
function remember(application: Application) {
  selected.value = application;
  emit('select', application);
}
function chooseApplication(id?: string) {
  applicationId.value = id ?? '';
}
</script>

<template>
  <div class="my-3">
    <div class="row g-2 align-items-end">
      <div class="col-12 col-md">
        <span class="small text-body-secondary d-block mb-1">Application</span>
        <button
          type="button"
          class="btn btn-outline-secondary d-flex align-items-center gap-2 w-100 text-start"
          :disabled="disabled"
          aria-haspopup="dialog"
          :aria-expanded="panel === 'application'"
          :title="selected?.name ?? 'Choose application'"
          :aria-label="`Application: ${selected?.name ?? 'Choose application'}`"
          @click="panel = 'application'"
        >
          <span aria-hidden="true">▦</span>
          <span class="text-truncate flex-grow-1">{{
            selected?.name ?? (applicationId ? 'Loading application…' : 'Choose application')
          }}</span>
          <small v-if="applicationHint" class="text-truncate">{{ applicationHint }}</small>
          <span aria-hidden="true">⌄</span>
        </button>
      </div>
      <div class="col-12 col-md">
        <span class="small text-body-secondary d-block mb-1">{{ attributeLabel }}</span>
        <button
          type="button"
          class="btn btn-outline-secondary d-flex align-items-center gap-2 w-100 text-start"
          :disabled="disabled || attributeDisabled || !applicationId"
          aria-haspopup="dialog"
          :aria-expanded="panel === 'attribute'"
          :title="path || 'Choose attribute'"
          :aria-label="`${attributeLabel}: ${fieldLabel || 'Choose attribute'}`"
          @click="panel = 'attribute'"
        >
          <span aria-hidden="true">#</span>
          <span class="text-truncate flex-grow-1">{{ fieldLabel || 'Choose attribute' }}</span>
          <span aria-hidden="true">⌄</span>
        </button>
      </div>
      <div class="col-12 col-md-auto"><slot name="transformations" /></div>
    </div>
    <p v-if="error" class="text-danger small mt-2" role="alert">{{ error }}</p>
    <AppDialog
      :open="panel !== null"
      :title="panel === 'application' ? 'Select application' : attributeLabel"
      :busy="disabled"
      @close="panel = null"
    >
      <template v-if="panel === 'application'">
        <fieldset class="border-0 p-0 m-0" :disabled="disabled || applicationDisabled">
          <ApplicationSelector
            :request="request"
            :model-value="applicationId"
            @update:model-value="chooseApplication"
            @select="remember"
          />
        </fieldset>
        <slot name="application-details" />
      </template>
      <template v-if="panel === 'attribute'">
        <AccountAttributeField
          v-model="path"
          :label="attributeLabel"
          :options="options"
          :disabled="disabled || attributeDisabled"
        />
        <p class="form-text">
          Choose a schema attribute or enter a custom path. Use / for nested properties, ~1 for a
          slash inside a key, and ~0 for a tilde.
        </p>
      </template>
      <template #footer
        ><AppButton :disabled="disabled" @click="panel = null" variant="primary" label="Done"
      /></template>
    </AppDialog>
  </div>
</template>
