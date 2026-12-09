<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { onMounted, ref } from 'vue';

type Notification = { id: string; subject: string; message: string; createdAt: string };
const props = defineProps<{
  request: ApiRequest;
}>();
const notifications = ref<Notification[]>([]);
const loading = ref(true);
const error = ref('');

async function refresh() {
  loading.value = true;
  error.value = '';
  try {
    notifications.value = await props.request<Notification[]>('access-requests/notifications');
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to load notifications';
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void refresh();
});
</script>

<template>
  <section class="container-fluid px-3 px-lg-4 py-4 notifications-page">
    <WorkspaceHeading>Notifications</WorkspaceHeading>
    <p class="text-body-secondary mb-4">
      Updates and actions related to your access, including requests, reviews, and certifications.
    </p>
    <AppButton :disabled="loading" @click="refresh" label="Refresh" />
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
    <p v-if="loading" role="status">Loading notifications…</p>
    <section v-else-if="!error" class="card mt-3" aria-label="Your notifications">
      <p v-if="!notifications.length" class="text-center text-body-secondary p-4 p-md-5">
        You have no notifications yet.
      </p>
      <article v-for="item in notifications" :key="item.id" class="p-3 p-md-4 border-bottom">
        <div class="d-flex flex-wrap align-items-baseline justify-content-between gap-3">
          <h2 class="fs-6 mb-0 text-break">{{ item.subject }}</h2>
          <time class="small text-body-secondary" :datetime="item.createdAt">{{
            new Date(item.createdAt).toLocaleString()
          }}</time>
        </div>
        <p class="notification-message text-break mb-0 mt-2">{{ item.message }}</p>
      </article>
    </section>
  </section>
</template>

<style scoped>
.notification-message {
  white-space: pre-wrap;
}
</style>
