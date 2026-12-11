import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { AppConfigService } from './common/config/app-config.service';
import { resolveTrustProxy } from './common/http/trust-proxy';
import { AppLogger } from './common/logging/app-logger.service';

async function bootstrap(): Promise<void> {
  const adapter = new FastifyAdapter({
    bodyLimit: 5 * 1024 * 1024,
    trustProxy: resolveTrustProxy(process.env.TRUST_PROXY),
    logger: false,
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    adapter,
    {
      rawBody: true,
    },
  );
  const config = app.get(AppConfigService);
  const logger = app.get(AppLogger);
  app.useLogger(logger);
  configureApp(app, config);

  logger.event(
    'info',
    'app.start',
    {
      nodeEnv: config.value.nodeEnv,
      port: config.value.port,
      paymentsConfigured: config.value.qvapay.configured,
      swaggerEnabled: config.value.swaggerEnabled,
    },
    'APP',
  );
  app.getHttpServer().on('close', () => {
    logger.event('info', 'app.shutdown', {}, 'APP');
  });
  process.on('unhandledRejection', (reason: unknown) => {
    logger.event('error', 'process.exception', {
      errorName: reason instanceof Error ? reason.name : 'UnknownError',
    });
  });
  process.on('uncaughtException', (error: Error) => {
    logger.event('error', 'process.exception', {
      errorName: error.name,
      stack: error.stack,
    });
    process.exit(1);
  });

  app.enableShutdownHooks();
  await app.listen(config.value.port, '0.0.0.0');
}

void bootstrap();
