<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import { computed, ref, watch } from 'vue';
import {
  type AccountSchemaAttribute,
  schemaPath,
  parseSchemaPath,
} from '../../../../../api/src/contracts/account-schema';
const fields = defineModel<AccountSchemaAttribute[]>({ required: true });
const props = defineProps<{ disabled: boolean; entitlement?: boolean }>();
const path = ref('');
const label = ref('');
const dataType = ref<AccountSchemaAttribute['dataType']>('string');
const multiValued = ref(false);
const filter = ref('');
const error = ref('');
const page = ref(0);
const visible = computed(() =>
  fields.value.filter((field) =>
    `${field.label} ${schemaPath(field.path)}`.toLowerCase().includes(filter.value.toLowerCase()),
  ),
);
watch(filter, () => (page.value = 0));
watch(
  () => visible.value.length,
  (length) => {
    page.value = Math.min(page.value, Math.max(0, Math.ceil(length / 25) - 1));
  },
);
function patch(index: number, patch: Partial<AccountSchemaAttribute>) {
  fields.value = fields.value.map((field, i) => (i === index ? { ...field, ...patch } : field));
}
function add() {
  const parts = parseSchemaPath(path.value.trim());
  const roots = props.entitlement
    ? ['externalId', 'name', 'description', 'status']
    : ['username', 'externalId', 'status'];
  error.value = '';
  if (
    parts.length > 12 ||
    parts.some(
      (part) =>
        !part || part.length > 256 || ['__proto__', 'prototype', 'constructor'].includes(part),
    ) ||
    !(
      (roots.includes(parts[0]!) && parts.length === 1) ||
      (parts[0] === 'attributes' && parts.length > 1)
    )
  ) {
    error.value = 'Enter a supported field path, such as attributes/department.';
    return;
  }
  if (fields.value.some((field) => schemaPath(field.path) === schemaPath(parts))) {
    error.value = 'This attribute path is already defined.';
    return;
  }
  if (fields.value.length >= 500) {
    error.value = 'A type can contain up to 500 attributes.';
    return;
  }
  fields.value = [
    ...fields.value,
    {
      path: parts,
      label: label.value.trim() || parts.at(-1)!,
      dataType: dataType.value,
      multiValued: multiValued.value,
    },
  ];
  filter.value = '';
  page.value = Math.floor((fields.value.length - 1) / 25);
  path.value = '';
  label.value = '';
  dataType.value = 'string';
  multiValued.value = false;
}
</script>
<template>
  <fieldset :disabled="disabled" class="border-0 p-0 m-0">
    <FormField
      label="Find an attribute"
      v-model="filter"
      type="search"
      placeholder="Search by label or path"
    />
    <p class="form-text" role="status">
      {{ fields.length }} attributes · {{ visible.length }} matching
    </p>
    <div class="table-responsive" v-if="visible.length">
      <table class="table align-middle">
        <thead>
          <tr>
            <th scope="col">Field path</th>
            <th scope="col">Label</th>
            <th scope="col">Type</th>
            <th scope="col">Multiple values</th>
            <th scope="col"><span class="visually-hidden">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="field in visible.slice(page * 25, (page + 1) * 25)"
            :key="schemaPath(field.path)"
          >
            <td>
              <code>{{ schemaPath(field.path) }}</code>
            </td>
            <td>
              <input
                class="form-control"
                :value="field.label"
                :aria-label="`Label for ${schemaPath(field.path)}`"
                required
                maxlength="200"
                @input="
                  patch(fields.indexOf(field), { label: ($event.target as HTMLInputElement).value })
                "
              />
            </td>
            <td>
              <select
                class="form-select"
                :value="field.dataType"
                :aria-label="`Data type for ${schemaPath(field.path)}`"
                @change="
                  patch(fields.indexOf(field), {
                    dataType: ($event.target as HTMLSelectElement)
                      .value as AccountSchemaAttribute['dataType'],
                  })
                "
              >
                <option
                  v-for="type in ['string', 'number', 'boolean', 'object', 'unknown']"
                  :key="type"
                >
                  {{ type }}
                </option>
              </select>
            </td>
            <td>
              <input
                class="form-check-input"
                type="checkbox"
                :checked="field.multiValued"
                :aria-label="`Multiple values for ${schemaPath(field.path)}`"
                @change="
                  patch(fields.indexOf(field), {
                    multiValued: ($event.target as HTMLInputElement).checked,
                  })
                "
              />
            </td>
            <td>
              <AppButton
                :aria-label="`Remove ${field.label}`"
                @click="fields = fields.filter((item) => item !== field)"
                class="btn-sm"
                variant="outline-danger"
                label="Remove"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="text-body-secondary py-3">
      {{
        fields.length
          ? 'No matching attributes. Try another label or path.'
          : 'No attributes defined yet. Add the fields this type uses below.'
      }}
    </p>
    <nav
      v-if="visible.length > 25"
      class="d-flex align-items-center gap-3 my-3"
      aria-label="Attribute pages"
    >
      <AppButton :disabled="page === 0" @click="page--" class="btn-sm" label="Previous" />
      <span>Page {{ page + 1 }} of {{ Math.ceil(visible.length / 25) }}</span>
      <AppButton
        :disabled="(page + 1) * 25 >= visible.length"
        @click="page++"
        class="btn-sm"
        label="Next"
      />
    </nav>
    <details class="border rounded p-3 my-3">
      <summary class="fw-semibold">＋ Add an attribute</summary>
      <p class="form-text mt-3">
        Use
        {{ entitlement ? 'externalId, name, description, status' : 'username, externalId, status' }}
        or attributes/fieldName. Nested fields use /; escape a literal / as ~1 and ~ as ~0.
      </p>
      <FormField
        label="Field path"
        v-model="path"
        placeholder="attributes/department"
        @keydown.enter.prevent="add"
      />
      <FormField
        label="Label"
        v-model="label"
        maxlength="200"
        placeholder="Defaults to the field name"
        @keydown.enter.prevent="add"
      />
      <FormField label="Data type" as="select" v-model="dataType"
        ><option v-for="type in ['string', 'number', 'boolean', 'object', 'unknown']" :key="type">
          {{ type }}
        </option></FormField
      >
      <label class="form-label d-block my-3"
        ><input type="checkbox" class="form-check-input me-2" v-model="multiValued" />Multiple
        values</label
      >
      <p v-if="error" class="text-danger" role="alert">{{ error }}</p>
      <AppButton
        :disabled="fields.length >= 500"
        @click="add"
        variant="outline-primary"
        label="Add attribute"
      />
    </details>
    <p class="form-text">Use Save application to save schema and type changes.</p>
  </fieldset>
</template>
