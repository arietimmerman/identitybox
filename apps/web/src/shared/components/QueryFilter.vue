<script setup lang="ts">
import AppButton from './AppButton.vue';
import FilterValue from './FilterValue.vue';
import { computed } from 'vue';
import type { Catalog, Filter } from '../query-model';
import { empty } from '../query-model';
const props = withDefaults(
  defineProps<{
    modelValue: Filter;
    catalog: Catalog;
    dataset: string;
    depth?: number;
    request?: <T>(path: string, body?: unknown, method?: string) => Promise<T>;
  }>(),
  { depth: 0 },
);
const emit = defineEmits<{ 'update:modelValue': [Filter] }>();
const data = computed(() => props.catalog[props.dataset]);
const field = computed(() =>
  props.modelValue.kind === 'condition'
    ? data.value.fields.find((f) => f.key === (props.modelValue as { field: string }).field)
    : undefined,
);
const labels: Record<string, string> = {
  eq: 'is',
  ne: 'is not',
  contains: 'contains',
  startsWith: 'starts with',
  in: 'is one of',
  has: 'contains value',
  empty: 'is empty',
  notEmpty: 'is not empty',
  isNull: 'is missing',
  notNull: 'is present',
  gt: 'greater than',
  gte: 'at least',
  lt: 'less than',
  lte: 'at most',
};
function update(patch: object) {
  emit('update:modelValue', { ...props.modelValue, ...patch } as Filter);
}
function changeField(key: string) {
  const f = data.value.fields.find((f) => f.key === key)!;
  update({
    field: key,
    op: f.operators[0],
    value: f.type === 'boolean' ? true : f.type === 'number' ? 0 : '',
  });
}
function condition(): Filter {
  const f = data.value.fields.find((f) => f.key !== 'id')!;
  return {
    kind: 'condition',
    field: f.key,
    op: 'eq',
    value: f.type === 'boolean' ? true : f.type === 'number' ? 0 : '',
  };
}
function children(): Filter[] {
  return 'children' in props.modelValue ? props.modelValue.children : [];
}
function add(n: Filter) {
  update({ children: [...children(), n] });
}
function changeGroup(kind: 'all' | 'any' | 'not') {
  const existing = children();
  update({
    kind,
    children:
      kind === 'not'
        ? [
            props.modelValue.kind === 'not'
              ? existing[0]
              : { kind: props.modelValue.kind, children: existing },
          ]
        : existing,
  });
}
function replace(i: number, n?: Filter) {
  update({ children: children().flatMap((c, j) => (i === j ? (n ? [n] : []) : [c])) });
}
function booleanChanged(event: Event) {
  update({ value: (event.target as HTMLSelectElement).value === 'true' });
}
</script>
<template>
  <div class="report-filter flex-grow-1 border-start ps-3 my-2">
    <template v-if="'children' in modelValue">
      <div class="d-flex flex-wrap align-items-center gap-2 my-2">
        <label class="form-label d-flex flex-wrap align-items-center gap-2 mb-0"
          >Match
          <select
            class="form-select w-auto mw-100"
            :value="modelValue.kind"
            aria-label="Condition group"
            @change="
              changeGroup(($event.target as HTMLSelectElement).value as 'all' | 'any' | 'not')
            "
          >
            <option value="all">All conditions</option>
            <option value="any">Any condition</option>
            <option value="not">Not</option>
          </select></label
        >
      </div>
      <p v-if="!modelValue.children.length" class="small text-body-secondary">
        No conditions.
        {{ modelValue.kind === 'any' ? 'No records will match.' : 'All records match.' }}
      </p>
      <div
        v-for="(child, i) in modelValue.children"
        :key="i"
        class="d-flex align-items-start gap-2"
      >
        <QueryFilter
          :model-value="child"
          :catalog="catalog"
          :request="request"
          :dataset="dataset"
          :depth="depth + 1"
          @update:model-value="replace(i, $event)"
        /><AppButton
          v-if="modelValue.kind !== 'not'"
          title="Remove condition"
          aria-label="Remove condition"
          @click="replace(i)"
          class="btn-sm"
          label="×"
        />
      </div>
      <div
        v-if="depth < 5 && modelValue.kind !== 'not'"
        class="d-flex flex-wrap align-items-center gap-2 my-2"
      >
        <AppButton @click="add(condition())" class="btn-sm" label="+ Condition" /><AppButton
          @click="add(empty())"
          class="btn-sm"
          label="+ Group"
        /><AppButton
          v-if="Object.keys(data.relations).length"
          @click="
            add({
              kind: 'relation',
              relation: Object.keys(data.relations)[0],
              mode: 'any',
              filter: empty(),
            })
          "
          class="btn-sm"
          label="+ Related records"
        />
      </div>
    </template>
    <template v-else-if="modelValue.kind === 'condition'">
      <div class="d-flex flex-wrap align-items-center gap-2 my-2">
        <select
          class="form-select w-auto mw-100"
          :value="modelValue.field"
          aria-label="Field"
          @change="changeField(($event.target as HTMLSelectElement).value)"
        >
          <option v-if="!field" :value="modelValue.field">
            Unavailable: {{ modelValue.field }}
          </option>
          <option v-for="f in data.fields" :key="f.key" :value="f.key">{{ f.label }}</option>
        </select>
        <select
          class="form-select w-auto mw-100"
          :value="modelValue.op"
          aria-label="Operator"
          @change="
            update({
              op: ($event.target as HTMLSelectElement).value,
              value:
                ($event.target as HTMLSelectElement).value === 'in'
                  ? Array.isArray(modelValue.value)
                    ? modelValue.value
                    : modelValue.value === '' || modelValue.value == null
                      ? []
                      : [modelValue.value]
                  : Array.isArray(modelValue.value)
                    ? modelValue.value[0]
                    : modelValue.value,
            })
          "
        >
          <option v-for="op in field?.operators ?? []" :key="op" :value="op">
            {{ labels[op] ?? op }}
          </option>
        </select>
        <template v-if="!['empty', 'notEmpty', 'isNull', 'notNull'].includes(modelValue.op)"
          ><select
            class="form-select w-auto mw-100"
            v-if="field?.type === 'boolean' && modelValue.op !== 'in'"
            :value="String(modelValue.value)"
            aria-label="Value"
            @change="booleanChanged"
          >
            <option value="true">True</option>
            <option value="false">False</option></select
          ><FilterValue
            v-else-if="field"
            :model-value="modelValue.value"
            :field="field"
            :dataset="dataset"
            :operator="modelValue.op"
            :request="request"
            @update:model-value="update({ value: $event })"
        /></template>
      </div>
    </template>
    <template v-else>
      <div class="d-flex flex-wrap align-items-center gap-2 my-2">
        <select
          class="form-select w-auto mw-100"
          :value="modelValue.relation"
          aria-label="Relationship"
          @change="
            update({ relation: ($event.target as HTMLSelectElement).value, filter: empty() })
          "
        >
          <option v-for="(r, key) in data.relations" :key="key" :value="key">
            {{ r.label }}
          </option></select
        ><select
          class="form-select w-auto mw-100"
          :value="modelValue.mode"
          aria-label="Relationship matching"
          @change="
            update({ mode: ($event.target as HTMLSelectElement).value, op: 'gte', value: 1 })
          "
        >
          <option value="any">Has a matching record</option>
          <option value="none">Has no matching record</option>
          <option value="count">Number of matching records</option></select
        ><template v-if="modelValue.mode === 'count'"
          ><select
            class="form-select w-auto mw-100"
            :value="modelValue.op"
            aria-label="Count comparison"
            @change="update({ op: ($event.target as HTMLSelectElement).value })"
          >
            <option v-for="op in ['eq', 'ne', 'gt', 'gte', 'lt', 'lte']" :value="op">
              {{ labels[op] }}
            </option></select
          ><input
            class="form-control w-auto mw-100"
            type="number"
            min="0"
            :value="modelValue.value"
            aria-label="Count"
            @input="update({ value: Number(($event.target as HTMLInputElement).value) })"
        /></template>
      </div>
      <p class="small text-body-secondary">Conditions below apply to the same related record.</p>
      <QueryFilter
        v-if="data.relations[modelValue.relation]"
        :model-value="modelValue.filter"
        :catalog="catalog"
        :request="request"
        :dataset="data.relations[modelValue.relation].target"
        :depth="depth + 1"
        @update:model-value="update({ filter: $event })"
      />
    </template>
  </div>
</template>

<style scoped>
.report-filter {
  min-width: 0;
}
</style>
