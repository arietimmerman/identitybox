import { ref, type Ref } from 'vue';

export function useMutation(fallback: string, error = ref(''), notice?: Ref<string>) {
  const busy = ref(false);
  async function run(work: () => Promise<void>) {
    if (busy.value) return false;
    busy.value = true;
    error.value = '';
    if (notice) notice.value = '';
    try {
      await work();
      return true;
    } catch (failure) {
      error.value = failure instanceof Error ? failure.message : fallback;
      return false;
    } finally {
      busy.value = false;
    }
  }
  return { busy, error, run };
}
