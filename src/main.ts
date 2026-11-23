import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { AppConfigService } from './common/config/app-config.service';

async function bootstrap(): Promise<void> {
  const adapter = new FastifyAdapter({
    bodyLimit: 5 * 1024 * 1024,
    trustProxy: process.env.TRUST_PROXY === 'true',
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
  configureApp(app, config);
  app.enableShutdownHooks();
  await app.listen(config.value.port, '0.0.0.0');
}

void bootstrap();
