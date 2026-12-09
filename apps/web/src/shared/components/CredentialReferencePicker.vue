<script setup lang="ts">
import { computed, inject, onMounted, ref } from 'vue';
import type { ApiRequest } from '../api/api-client';
const model = defineModel<{ provider: string; secret: string }>({ required: true });
const request = inject<ApiRequest | undefined>('credentialProviderRequest', undefined);
const items = ref<{ id: string; name: string; linked: boolean; secrets: string[] }[]>([]);
const error = ref('');
const available = computed(() => items.value.filter((p) => p.linked));
const selected = computed(() => available.value.find((p) => p.id === model.value.provider));
onMounted(async () => {
  if (!request) return;
  try {
    items.value = (await request<{ items: typeof items.value }>('credential-providers')).items;
  } catch (e) {
    error.value = (e as Error).message;
  }
});
</script>
<template>
  <div class="mt-3">
    <p v-if="error" class="text-danger" role="alert">{{ error }}</p>
    <label class="form-label d-block"
      >Credential provider
      <select
        class="form-select mt-1"
        :value="model.provider"
        required
        @change="model = { provider: ($event.target as HTMLSelectElement).value, secret: '' }"
      >
        <option value="">Choose a provider</option>
        <option v-if="model.provider && !selected" :value="model.provider" disabled>
          {{ model.provider }} (unavailable)
        </option>
        <option v-for="p in available" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
    </label>
    <label class="form-label d-block mt-3"
      >Secret
      <select class="form-select mt-1" v-model="model.secret" :disabled="!selected" required>
        <option value="">Choose a secret</option>
        <option
          v-if="model.secret && !selected?.secrets.includes(model.secret)"
          :value="model.secret"
          disabled
        >
          {{ model.secret }} (unavailable)
        </option>
        <option v-for="secret in selected?.secrets ?? []" :key="secret" :value="secret">
          {{ secret }}
        </option>
      </select>
    </label>
    <p class="form-text">
      Secret values are read when the connection runs.
      <a href="#credential-providers" target="_blank" rel="noopener">Manage credential providers</a>
    </p>
    <p v-if="!error && !available.length" class="form-text">
      No credential providers are linked. Ask your deployment operator to approve a vault, then link
      it in Credential providers.
    </p>
  </div>
</template>
