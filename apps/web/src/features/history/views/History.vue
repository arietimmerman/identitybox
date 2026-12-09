<script setup lang="ts">
import ObjectHistory from '../../../shared/components/ObjectHistory.vue';
defineProps<{ request: <T>(path: string, body?: unknown, method?: string) => Promise<T> }>();
</script>
<template><ObjectHistory :request="request" /></template>
