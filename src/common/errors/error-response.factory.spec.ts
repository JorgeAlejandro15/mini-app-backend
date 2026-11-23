import { HttpException, HttpStatus } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { AppError } from './app-error';
import { ErrorResponseFactory } from './error-response.factory';

describe('ErrorResponseFactory', () => {
  const factory = new ErrorResponseFactory();

  it('hides the cause of an unknown error', () => {
    const body = factory.toResponse(
      new Error('redis://user:pass@host'),
      'req-1',
    );

    expect(body).toEqual({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message:
        'No pudimos completar la operación. Inténtalo de nuevo; si persiste, comparte la referencia de la solicitud.',
      details: [],
      requestId: 'req-1',
    });
    expect(JSON.stringify(body)).not.toContain('redis://');
  });

  it('maps a Fastify body-limit error', () => {
    const body = factory.toResponse(
      { code: 'FST_ERR_CTP_BODY_TOO_LARGE' },
      'req-2',
    );
    expect(body.statusCode).toBe(413);
    expect(body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('maps a throttling error with Retry-After', () => {
    const body = factory.toResponse(new ThrottlerException(), 'req-3');
    expect(body.statusCode).toBe(429);
    expect(body.code).toBe('RATE_LIMITED');
    expect(body.retryAfterSeconds).toBe(60);
  });

  it('maps an HttpException by status', () => {
    const body = factory.toResponse(
      new HttpException('x', HttpStatus.NOT_FOUND),
      'req-4',
    );
    expect(body.statusCode).toBe(404);
    expect(body.code).toBe('ROUTE_NOT_FOUND');
  });

  it('maps an error object with a numeric status', () => {
    const body = factory.toResponse({ statusCode: 404 }, 'req-6');
    expect(body.statusCode).toBe(404);
    expect(body.code).toBe('ROUTE_NOT_FOUND');
  });

  it('preserves an AppError public message and details', () => {
    const error = new AppError('PAYMENT_PENDING', {
      message: 'Espera unos segundos.',
      details: [{ field: 'orderId', message: 'Pendiente' }],
      retryAfterSeconds: 5,
    });
    const body = factory.toResponse(error, 'req-5');

    expect(body.code).toBe('PAYMENT_PENDING');
    expect(body.message).toBe('Espera unos segundos.');
    expect(body.details).toEqual([{ field: 'orderId', message: 'Pendiente' }]);
    expect(body.retryAfterSeconds).toBe(5);
  });
});
