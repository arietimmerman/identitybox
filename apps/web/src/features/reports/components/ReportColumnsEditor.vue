<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { computed, ref } from 'vue';
const columns = defineModel<string[]>({ required: true });
const props = defineProps<{ fields: { key: string; label: string }[] }>();
const emit = defineEmits<{ change: [] }>();
const fieldSearch = ref('');
const filteredFields = computed(() =>
  props.fields.filter((field) =>
    field.label.toLowerCase().includes(fieldSearch.value.toLowerCase()),
  ),
);
function toggleColumn(key: string) {
  const i = columns.value.indexOf(key);
  if (i < 0) columns.value.push(key);
  else columns.value.splice(i, 1);
  emit('change');
}
function moveColumn(index: number, delta: number) {
  const values = columns.value;
  [values[index], values[index + delta]] = [values[index + delta], values[index]];
}
</script>
<template>
  <div class="row g-4 mt-2">
    <div class="col-lg-6">
      <h3 class="fs-6 mb-2">Available columns</h3>
      <input
        class="form-control"
        v-model="fieldSearch"
        placeholder="Find a column…"
        aria-label="Find a column"
      />
      <div class="report-field-list overflow-auto py-2">
        <label
          class="d-flex align-items-center gap-2 p-2 mb-0"
          v-for="f in filteredFields"
          :key="f.key"
          ><input
            class="form-check-input flex-shrink-0"
            type="checkbox"
            :checked="columns.includes(f.key)"
            :disabled="!columns.includes(f.key) && columns.length >= 30"
            @change="toggleColumn(f.key)"
          />
          {{ f.label }}</label
        >
      </div>
    </div>
    <div class="col-lg-6">
      <h3 class="fs-6 mb-2">Selected · {{ columns.length }}</h3>
      <ol class="list-unstyled d-grid gap-2 mt-3">
        <li
          class="d-flex flex-wrap align-items-center gap-2 border rounded p-2"
          v-for="(key, i) in columns"
          :key="key"
        >
          <span class="flex-grow-1">{{ fields.find((f) => f.key === key)?.label ?? key }}</span
          ><AppButton
            :disabled="i === 0"
            aria-label="Move column up"
            @click="moveColumn(i, -1)"
            type="submit"
            label="↑"
          /><AppButton
            :disabled="i === columns.length - 1"
            aria-label="Move column down"
            @click="moveColumn(i, 1)"
            type="submit"
            label="↓"
          /><AppButton
            aria-label="Remove column"
            @click="toggleColumn(key)"
            type="submit"
            label="×"
          />
        </li>
      </ol>
    </div>
  </div>
</template>
