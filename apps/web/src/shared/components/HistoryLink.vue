<script setup lang="ts">
defineProps<{ type: string; objectId: string }>();
</script>
<template>
  <a
    class="btn btn-outline-secondary btn-sm"
    :href="`#history?type=${encodeURIComponent(type)}&objectId=${encodeURIComponent(objectId)}&related=true`"
    >History</a
  >
</template>
