import { HttpException } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';

// Keep already-computed results in the bounded batch while the runner is busy.
// Retrying the entire batch would replay successful scripts and exhaust its quota again.
export async function refreshTransform<T>(
  work: () => Promise<T>,
  wait: (ms: number) => Promise<unknown> = delay,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : undefined;
      const retries = status === 429 ? 7 : status === 503 ? 2 : 0;
      if (attempt >= retries) throw error;
      await wait(Math.min(30000, 1000 * 2 ** attempt));
    }
  }
}

export function refreshFailureMessage(error: unknown): string {
  // HTTP exceptions already contain client-safe transform/validation messages.
  // Never persist raw database or unexpected exception details in the task response.
  return error instanceof HttpException
    ? error.message
    : 'Refresh failed unexpectedly. Check the server log for this task.';
}
