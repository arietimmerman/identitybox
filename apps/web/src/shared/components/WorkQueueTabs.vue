<script setup lang="ts">
defineProps<{
  label: string;
  active: string;
  items: { key: string; label: string; href?: string }[];
  busy?: boolean;
}>();
const emit = defineEmits<{ change: [key: string] }>();
</script>
<template>
  <nav class="nav nav-tabs mb-3" :aria-label="label">
    <template v-for="item in items" :key="item.key">
      <a
        v-if="item.href"
        :href="item.href"
        class="nav-link"
        :class="{ active: active === item.key }"
        :aria-current="active === item.key ? 'page' : undefined"
        >{{ item.label }}</a
      >
      <button
        v-else
        type="button"
        class="nav-link"
        :class="{ active: active === item.key }"
        :aria-pressed="active === item.key"
        :disabled="busy"
        @click="emit('change', item.key)"
      >
        {{ item.label }}
      </button>
    </template>
  </nav>
</template>
