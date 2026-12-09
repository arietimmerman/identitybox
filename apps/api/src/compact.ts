import { createApp } from './main';
import { startWorker } from './worker';
import { logError } from './platform/observability/error-logging';

/** One Nest context and tenant pool; queue credentials remain independently restricted. */
export async function startCompact() {
  const app = await createApp(false);
  let worker: Awaited<ReturnType<typeof startWorker>> | undefined;
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      // Refuse new HTTP requests, but retain domain services until accepted work drains.
      const server = app.getHttpServer();
      const drained = server.listening
        ? new Promise<void>((resolve, reject) =>
            server.close((error?: Error) => (error ? reject(error) : resolve())),
          )
        : Promise.resolve();
      await Promise.all([drained, worker?.close()]);
      await app.close();
    })());
  try {
    await app.init();
    worker = await startWorker(app);
    await app.listen(Number(process.env.PORT ?? 3000), '127.0.0.1');
    return { app, close };
  } catch (error) {
    await close();
    throw error;
  }
}

if (require.main === module) {
  process.on('uncaughtExceptionMonitor', (error) =>
    logError(error, { event: 'compact.uncaughtException' }),
  );
  void startCompact()
    .then((runtime) => {
      for (const signal of ['SIGINT', 'SIGTERM'] as const)
        process.once(
          signal,
          () =>
            void runtime.close().catch((error) => {
              logError(error, { event: 'compact.shutdown.error' });
              process.exitCode = 1;
            }),
        );
    })
    .catch((error) => {
      logError(error, { event: 'compact.startup.error' });
      process.exitCode = 1;
    });
}
