<script setup lang="ts">
import AppButton from './AppButton.vue';
import { computed, ref, useId } from 'vue';
defineOptions({ inheritAttrs: false });
const props = defineProps<{
  options: { label: string; value: string }[];
  disabled?: boolean;
}>();
const model = defineModel<string>({ required: true });
const input = ref<HTMLInputElement>();
defineExpose({ focus: () => input.value?.focus() });
const open = ref(false);
const query = ref('');
const panelId = useId();
const suggestionsId = useId();
const matches = computed(() => {
  const search = query.value.toLocaleLowerCase();
  return props.options.filter((field) =>
    `${field.label} ${field.value}`.toLocaleLowerCase().includes(search),
  );
});
function choose(value: string) {
  model.value = value;
  open.value = false;
}
function leave(event: FocusEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null))
    open.value = false;
}
</script>
<template>
  <span class="d-block" @focusout="leave" @keydown.esc.prevent="open = false">
    <span class="input-group">
      <input
        ref="input"
        v-bind="$attrs"
        v-model="model"
        :list="suggestionsId"
        autocomplete="off"
        pattern="(?:[^~]|~[01])*"
        title="Use ~0 for a tilde and ~1 for a slash inside a key."
        class="form-control"
        :disabled="disabled"
      />
      <datalist :id="suggestionsId">
        <option v-for="field in options" :key="field.value" :value="field.value">
          {{ field.label }}
        </option>
      </datalist>
      <AppButton
        :disabled="disabled"
        :aria-expanded="open"
        :aria-controls="panelId"
        @click="
          open = !open;
          query = '';
        "
        label="Choose attribute"
      />
    </span>
    <span v-if="open" :id="panelId" class="d-block border rounded p-2 mt-1 bg-body">
      <input
        v-model="query"
        type="search"
        class="form-control mb-2"
        aria-label="Search account schema attributes"
        @keydown.enter.prevent
        placeholder="Search attributes"
        :disabled="disabled"
      />
      <span class="d-block overflow-auto" style="max-height: 16rem">
        <button
          v-for="field in matches"
          :key="field.value"
          type="button"
          class="btn btn-light d-block w-100 text-start mb-1"
          :disabled="disabled"
          @click="choose(field.value)"
        >
          {{ field.label }} <small class="text-body-secondary">({{ field.value }})</small>
        </button>
        <span v-if="!matches.length" class="d-block small text-body-secondary p-2">
          {{
            options.length
              ? 'No matching attributes.'
              : 'No account schema attributes available. Define or detect the schema on the application’s Account schema tab.'
          }}
        </span>
      </span>
    </span>
  </span>
</template>
