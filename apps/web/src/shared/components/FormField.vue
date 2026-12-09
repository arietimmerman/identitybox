<script setup lang="ts" generic="T extends string | number | string[] | null | undefined">
defineOptions({ inheritAttrs: false });
withDefaults(
  defineProps<{
    label: string;
    as?: 'input' | 'textarea' | 'select';
    labelClass?: string;
    help?: string;
    error?: string;
  }>(),
  { as: 'input', labelClass: 'form-label d-block my-3' },
);
const model = defineModel<T>();
</script>
<template>
  <label :class="labelClass"
    >{{ label }}
    <select :class="'form-select'" v-if="as === 'select'" v-bind="$attrs" v-model="model">
      <slot />
    </select>
    <textarea class="form-control" v-else-if="as === 'textarea'" v-bind="$attrs" v-model="model" />
    <input class="form-control" v-else v-bind="$attrs" v-model="model" />
    <small v-if="help" class="form-text d-block">{{ help }}</small>
    <small v-if="error" class="text-danger d-block" role="alert">{{ error }}</small>
  </label>
</template>
