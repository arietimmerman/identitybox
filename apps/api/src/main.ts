import { hostingProxy } from './modules/hosting/hosting-routing';
import { static as serveStatic } from 'express';
import { ApplicationValidationPipe } from './platform/security/oauth-validation.pipe';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import 'reflect-metadata';
import { AppModule } from './app.module';
import { ErrorLoggingFilter } from './interfaces/http/api-exception.filter';
import { logError } from './platform/observability/error-logging';

export async function createApp(shutdownHooks = true) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { abortOnError: false });
  // Only the local reverse proxy may supply forwarded client addresses.
  app.set('trust proxy', 'loopback');
  app.use(hostingProxy);
  if (process.env.HOSTING_RELEASES_DIR)
    app.use(
      '/_releases',
      serveStatic(process.env.HOSTING_RELEASES_DIR, {
        immutable: true,
        maxAge: '1y',
        index: false,
      }),
    );
  app.useBodyParser('json', { limit: '32mb', type: ['application/json'] });
  app.useGlobalFilters(new ErrorLoggingFilter());
  app.useGlobalPipes(
    new ApplicationValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
  );
  if (shutdownHooks) app.enableShutdownHooks();
  return app;
}

if (require.main === module) {
  process.on('uncaughtExceptionMonitor', (error) =>
    logError(error, { event: 'process.uncaughtException' }),
  );
  void createApp()
    .then((app) => app.listen(Number(process.env.PORT ?? 3000), '127.0.0.1'))
    .catch((error) => {
      logError(error, { event: 'startup.error' });
      process.exitCode = 1;
    });
}
