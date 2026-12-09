<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { adminGroupDescriptions, navigation, type Area, type Section } from './navigation';
const props = defineProps<{ area: Area; section: Section }>();
const emit = defineEmits<{ navigate: [] }>();
const search = ref('');
const expanded = ref<Record<string, boolean>>({});
watch(
  () => props.section,
  (section) => {
    const page = navigation.find((item) => item.id === section);
    if (page) expanded.value[page.group] = true;
    search.value = '';
  },
  { immediate: true },
);
watch(
  () => props.area,
  () => {
    search.value = '';
  },
);
const groups = computed(() => {
  const items = navigation.filter((item) => item.area === props.area);
  const query = search.value.trim().toLowerCase();
  return [...new Set(items.map((item) => item.group))]
    .map((label) => ({
      label,
      items: items.filter(
        (item) =>
          item.group === label &&
          (!query ||
            `${label} ${item.label} ${adminGroupDescriptions[label] ?? ''}`
              .toLowerCase()
              .includes(query)),
      ),
    }))
    .filter((group) => group.items.length);
});
function isOpen(label: string) {
  return (
    props.area === 'work' || label === 'Overview' || !!search.value.trim() || expanded.value[label]
  );
}
</script>
<template>
  <nav
    :aria-label="area === 'admin' ? 'Administration navigation' : 'My work navigation'"
    class="flex-grow-1"
  >
    <div v-if="area === 'admin'" class="mb-3">
      <label for="admin-menu-search" class="form-label small text-body-secondary"
        >Find a page</label
      >
      <input
        id="admin-menu-search"
        v-model="search"
        type="search"
        class="form-control form-control-sm"
        placeholder="Search administration"
      />
    </div>
    <section v-for="group in groups" :key="group.label" class="mb-3">
      <button
        v-if="area === 'admin' && group.label !== 'Overview'"
        type="button"
        class="btn w-100 d-flex align-items-center justify-content-between text-start px-2 py-2 gap-2"
        :class="
          navigation.find((item) => item.id === section)?.group === group.label
            ? 'text-primary fw-semibold'
            : 'text-body fw-semibold'
        "
        :aria-expanded="!!isOpen(group.label)"
        :aria-controls="`menu-${group.items[0]!.group.replaceAll(' ', '-')}`"
        :title="adminGroupDescriptions[group.label]"
        :disabled="!!search.trim()"
        @click="expanded[group.label] = !isOpen(group.label)"
      >
        <span>{{ group.label }}</span
        ><span aria-hidden="true">{{ isOpen(group.label) ? '−' : '+' }}</span>
      </button>
      <div
        v-else-if="group.label !== 'Overview'"
        class="small fw-semibold text-body-secondary px-3 mb-1"
      >
        {{ group.label }}
      </div>
      <ul
        v-show="isOpen(group.label)"
        :id="`menu-${group.items[0]!.group.replaceAll(' ', '-')}`"
        class="nav nav-pills flex-column gap-1"
        :class="{ 'border-start ms-2 ps-2': area === 'admin' && group.label !== 'Overview' }"
      >
        <li v-for="item in group.items" :key="item.id">
          <a
            class="nav-link py-2"
            :class="{
              active: section === item.id,
              'text-body': section !== item.id,
              'overview-link': area === 'admin' && group.label === 'Overview',
            }"
            :href="`#${item.hash}`"
            :aria-current="section === item.id ? 'page' : undefined"
            @click="emit('navigate')"
            >{{ item.label }}</a
          >
        </li>
      </ul>
    </section>
    <p v-if="!groups.length" class="small text-body-secondary" role="status">No matching pages.</p>
  </nav>
</template>

<style scoped>
/* Match group-button text, including its transparent Bootstrap border. */
.overview-link {
  padding-inline: calc(0.5rem + var(--bs-border-width));
}
</style>
