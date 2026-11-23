import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { AppLogger } from '../logging/app-logger.service';
import { RequestContextService } from '../logging/request-context.service';
import { ErrorResponseFactory } from './error-response.factory';

interface FilterResponse {
  status?: (code: number) => FilterResponse;
  json?: (body: unknown) => void;
  setHeader?: (name: string, value: string) => void;
  code?: (code: number) => FilterResponse;
  send?: (body: unknown) => void;
  header?: (name: string, value: string) => FilterResponse;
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
    this.setHeader(response, 'x-request-id', requestId);
    this.setHeader(response, 'Cache-Control', 'no-store');
    if (body.retryAfterSeconds !== undefined) {
      this.setHeader(response, 'Retry-After', String(body.retryAfterSeconds));
    }

    const withStatus = response.status
      ? response.status(body.statusCode)
      : response.code!(body.statusCode);
    if (withStatus.json) withStatus.json(body);
    else withStatus.send!(body);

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

  private setHeader(
    response: FilterResponse,
    name: string,
    value: string,
  ): void {
    if (response.setHeader) {
      response.setHeader(name, value);
      return;
    }
    response.header?.(name, value);
  }
}
