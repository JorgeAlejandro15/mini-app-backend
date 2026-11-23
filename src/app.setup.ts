import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppConfigService } from './common/config/app-config.service';
import { AppLogger } from './common/logging/app-logger.service';
import { RequestContextService } from './common/logging/request-context.service';
import { RequestLifecycleHooks } from './common/logging/request-lifecycle.hooks';

export function configureApp(
  app: NestFastifyApplication,
  config: AppConfigService,
): void {
  const hooks = new RequestLifecycleHooks(
    app.get(RequestContextService),
    app.get(AppLogger),
  );
  hooks.register(app.getHttpAdapter().getInstance());
  app.setGlobalPrefix('api');
  app.enableCors({
    origin: config.value.http.corsOrigins,
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    exposedHeaders: ['x-request-id', 'Retry-After'],
  });

  if (!config.value.swaggerEnabled) {
    return;
  }

  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('QvaTools API')
      .setDescription('Backend de pagos QvaPay, permisos y catálogos públicos.')
      .setVersion('1.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        'permission',
      )
      .build(),
  );
  SwaggerModule.setup('docs', app, document, { useGlobalPrefix: true });
}
