<script setup lang="ts">
import AppButton from './AppButton.vue';
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue';
import type { Field } from '../query-model';
type Value = string | number | boolean;
const props = defineProps<{
  modelValue: unknown;
  field: Field;
  dataset: string;
  operator: string;
  request?: <T>(path: string, body?: unknown, method?: string) => Promise<T>;
}>();
const emit = defineEmits<{ 'update:modelValue': [unknown] }>();
const id = useId(),
  draft = ref(''),
  focused = ref(false),
  loading = ref(false),
  failed = ref(false),
  more = ref(false);
const observed = ref<Value[]>([]);
const multiple = computed(() => props.operator === 'in');
const text = computed(() => (multiple.value ? draft.value : String(props.modelValue ?? '')));
const values = computed(() => (Array.isArray(props.modelValue) ? props.modelValue : []));
const canSuggest = computed(() => props.field.type !== 'date');
const options = computed(() => {
  const found = new Map<string, Value>();
  for (const value of [
    ...(props.field.examples ?? (props.field.type === 'boolean' ? [true, false] : [])),
    ...observed.value,
  ]) {
    if (!String(value).toLowerCase().includes(text.value.toLowerCase())) continue;
    if (multiple.value && values.value.includes(value)) continue;
    found.set(JSON.stringify(value), value);
  }
  return [...found.values()].slice(0, 50);
});
let sequence = 0,
  timer: ReturnType<typeof setTimeout> | undefined;
function schedule() {
  const current = ++sequence;
  if (timer) clearTimeout(timer);
  observed.value = [];
  loading.value = false;
  failed.value = false;
  more.value = false;
  if (!props.request || !focused.value || !canSuggest.value) return;
  loading.value = true;
  timer = setTimeout(async () => {
    try {
      const query = new URLSearchParams({
        dataset: props.dataset,
        field: props.field.key,
        search: text.value.slice(0, 200),
      });
      const result = await props.request!<{ items: Value[]; more: boolean }>(
        `reporting/values?${query}`,
      );
      if (current !== sequence) return;
      observed.value = result.items;
      more.value = result.more;
    } catch {
      if (current === sequence) failed.value = true;
    } finally {
      if (current === sequence) loading.value = false;
    }
  }, 250);
}
watch(() => [props.dataset, props.field.key, props.operator, text.value], schedule);
watch(
  () => [props.dataset, props.field.key, props.operator],
  () => {
    draft.value = '';
  },
);
function parse(value: string): Value {
  return props.field.type === 'number' && value !== ''
    ? Number(value)
    : props.field.type === 'boolean'
      ? value === 'true'
      : value;
}
function input(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  if (multiple.value) draft.value = value;
  else emit('update:modelValue', parse(value));
}
function add() {
  if (draft.value === '') return;
  const value = parse(draft.value);
  if (typeof value === 'number' && !Number.isFinite(value)) return;
  if (!values.value.includes(value)) emit('update:modelValue', [...values.value, value]);
  draft.value = '';
}
onBeforeUnmount(() => {
  sequence++;
  if (timer) clearTimeout(timer);
});
</script>
<template>
  <div class="filter-value">
    <div
      v-if="multiple && values.length"
      class="d-flex flex-wrap gap-1 mb-2"
      aria-label="Selected filter values"
    >
      <span
        v-for="(value, index) in values"
        :key="index"
        class="badge text-bg-secondary d-inline-flex align-items-center gap-1"
      >
        {{ value
        }}<button
          type="button"
          class="btn btn-sm p-0 text-white"
          :aria-label="`Remove value ${value}`"
          @click="
            emit(
              'update:modelValue',
              values.filter((_, i) => i !== index),
            )
          "
        >
          ×
        </button>
      </span>
    </div>
    <div class="d-flex gap-2 align-items-center">
      <input
        class="form-control"
        :type="field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'"
        :value="text"
        :list="canSuggest ? `${id}-values` : undefined"
        :step="field.type === 'number' ? 'any' : undefined"
        :aria-describedby="
          canSuggest && (request || field.examples?.length) ? `${id}-hint` : undefined
        "
        :aria-busy="loading"
        :placeholder="multiple ? 'Add a value' : 'Value'"
        aria-label="Filter value"
        autocomplete="off"
        @focus="
          focused = true;
          schedule();
        "
        @blur="focused = false"
        @input="input"
        @change="multiple && add()"
        @keydown.enter="
          (event) => {
            if (multiple) {
              event.preventDefault();
              add();
            }
          }
        "
      />
      <AppButton v-if="multiple" :disabled="!draft" @click="add" label="Add" />
    </div>
    <datalist v-if="canSuggest" :id="`${id}-values`">
      <option v-for="value in options" :key="JSON.stringify(value)" :value="String(value)" />
    </datalist>
    <small
      v-if="canSuggest && (request || field.examples?.length)"
      :id="`${id}-hint`"
      class="d-block text-body-secondary mt-1"
      role="status"
    >
      {{
        failed
          ? 'Suggestions unavailable. You can still enter a value.'
          : loading
            ? 'Finding values…'
            : more
              ? 'Showing up to 50 suggestions. Type to narrow the list.'
              : 'Choose a suggestion or enter a value.'
      }}
    </small>
  </div>
</template>
<style scoped>
.filter-value {
  min-width: 10rem;
  max-width: 100%;
}
</style>
