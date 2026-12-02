import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppConfigService } from './common/config/app-config.service';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { AppError } from './common/errors/app-error';
import { ErrorResponseFactory } from './common/errors/error-response.factory';
import type { ErrorResponse } from './common/errors/error-response.factory';
import { validationExceptionFactory } from './common/errors/validation.exception-factory';
import { AppLogger } from './common/logging/app-logger.service';
import { RequestContextService } from './common/logging/request-context.service';
import { RequestLifecycleHooks } from './common/logging/request-lifecycle.hooks';

interface RequestWithContext extends FastifyRequest {
  requestContext?: { requestId: string };
}

export function configureApp(
  app: NestFastifyApplication,
  config: AppConfigService,
): void {
  const requestContext = app.get(RequestContextService);
  const logger = app.get(AppLogger);
  const factory = app.get(ErrorResponseFactory);
  const adapter = app.getHttpAdapter();

  new RequestLifecycleHooks(requestContext, logger).register(
    adapter.getInstance(),
  );
  adapter
    .getInstance()
    .addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer' },
      (_request, body, done) => done(null, body),
    );
  app.setGlobalPrefix('api');
  app.enableCors({
    origin: config.value.http.corsOrigins,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'x-delivery-token',
    ],
    exposedHeaders: ['x-request-id', 'Retry-After'],
  });
  app.useGlobalFilters(
    new AllExceptionsFilter(factory, requestContext, logger),
  );
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      exceptionFactory: validationExceptionFactory,
      validationError: { target: false, value: false },
    }),
  );

  registerNotFoundHandler(app, factory, requestContext);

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

function registerNotFoundHandler(
  app: NestFastifyApplication,
  factory: ErrorResponseFactory,
  requestContext: RequestContextService,
): void {
  const adapter = app.getHttpAdapter();
  adapter
    .getInstance()
    .setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
      sendFastifyError(
        reply,
        factory.toResponse(
          new AppError('ROUTE_NOT_FOUND'),
          requestId(request, requestContext),
        ),
      );
    });
  (
    adapter as unknown as {
      setNotFoundHandler: (...args: unknown[]) => unknown;
    }
  ).setNotFoundHandler = () => adapter;
}

function requestId(
  request: FastifyRequest,
  context: RequestContextService,
): string {
  return (
    (request as RequestWithContext).requestContext?.requestId ??
    context.get()?.requestId ??
    randomUUID()
  );
}

function sendFastifyError(reply: FastifyReply, body: ErrorResponse): void {
  reply
    .code(body.statusCode)
    .header('x-request-id', body.requestId)
    .header('Cache-Control', 'no-store')
    .type('application/json; charset=utf-8');
  if (body.retryAfterSeconds !== undefined) {
    reply.header('Retry-After', String(body.retryAfterSeconds));
  }
  reply.send(body);
}
