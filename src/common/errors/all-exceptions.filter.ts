import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { AppLogger } from '../logging/app-logger.service';
import { RequestContextService } from '../logging/request-context.service';
import { ErrorResponseFactory } from './error-response.factory';

interface FilterResponse {
  status(code: number): FilterResponse;
  setHeader(name: string, value: string): void;
  json(body: unknown): void;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    private readonly factory: ErrorResponseFactory,
    private readonly context: RequestContextService,
    private readonly logger: AppLogger,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<FilterResponse>();
    const requestId = this.context.get()?.requestId ?? 'unknown';
    const body = this.factory.toResponse(exception, requestId);

    this.context.setErrorCode(body.code);
    response.setHeader('x-request-id', requestId);
    response.setHeader('Cache-Control', 'no-store');
    if (body.retryAfterSeconds !== undefined) {
      response.setHeader('Retry-After', String(body.retryAfterSeconds));
    }
    response.status(body.statusCode).json(body);

    if (body.statusCode >= 500) {
      const cause =
        typeof exception === 'object' && exception !== null
          ? (exception as { cause?: { name?: string; code?: string } }).cause
          : undefined;
      this.logger.event(
        'error',
        'http.error',
        {
          errorCode: body.code,
          errorName:
            exception instanceof Error ? exception.name : 'UnknownError',
          stack: exception instanceof Error ? exception.stack : undefined,
          causeName: cause?.name,
          causeCode: cause?.code,
        },
        'HTTP',
      );
    }
  }
}
