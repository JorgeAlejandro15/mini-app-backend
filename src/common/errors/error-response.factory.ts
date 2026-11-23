import { HttpException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { AppError } from './app-error';
import { AppErrorCode, ERROR_CATALOG, ErrorDetail } from './error-catalog';

export interface ErrorResponse {
  statusCode: number;
  code: AppErrorCode;
  message: string;
  details: ErrorDetail[];
  requestId: string;
  retryAfterSeconds?: number;
}

const FASTIFY_CODES: Record<string, AppErrorCode> = {
  FST_ERR_CTP_BODY_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  FST_ERR_CTP_INVALID_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  FST_ERR_CTP_INVALID_JSON_BODY: 'BAD_REQUEST',
  FST_ERR_CTP_EMPTY_JSON_BODY: 'BAD_REQUEST',
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: 'BAD_REQUEST',
};

const STATUS_CODES: Record<number, AppErrorCode> = {
  400: 'BAD_REQUEST',
  401: 'PERMISSION_REQUIRED',
  403: 'PERMISSION_REQUIRED',
  404: 'ROUTE_NOT_FOUND',
  409: 'BAD_REQUEST',
  410: 'INTERNAL_ERROR',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
};

export class ErrorResponseFactory {
  toResponse(exception: unknown, requestId: string): ErrorResponse {
    if (exception instanceof AppError) {
      return {
        statusCode: exception.statusCode,
        code: exception.code,
        message: exception.publicMessage,
        details: exception.details,
        requestId,
        ...(exception.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: exception.retryAfterSeconds }
          : {}),
      };
    }

    if (exception instanceof ThrottlerException) {
      return this.fromCode('RATE_LIMITED', requestId, 60);
    }

    const fastifyCode =
      typeof exception === 'object' && exception !== null
        ? (exception as { code?: unknown }).code
        : undefined;
    if (typeof fastifyCode === 'string' && FASTIFY_CODES[fastifyCode]) {
      return this.fromCode(FASTIFY_CODES[fastifyCode], requestId);
    }

    const statusFromObject = this.statusFrom(exception);
    if (statusFromObject !== undefined && STATUS_CODES[statusFromObject]) {
      return this.fromCode(
        STATUS_CODES[statusFromObject],
        requestId,
        statusFromObject === 429 ? 60 : undefined,
        statusFromObject,
      );
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code =
        STATUS_CODES[status] ??
        (status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST');
      return this.fromCode(
        code,
        requestId,
        status === 429 ? 60 : undefined,
        status,
      );
    }

    return this.fromCode('INTERNAL_ERROR', requestId);
  }

  private statusFrom(exception: unknown): number | undefined {
    if (typeof exception !== 'object' || exception === null) return undefined;
    const candidate = exception as {
      statusCode?: unknown;
      status?: unknown;
      getStatus?: () => unknown;
    };
    let raw = candidate.statusCode ?? candidate.status;
    if (raw === undefined && typeof candidate.getStatus === 'function') {
      raw = candidate.getStatus();
    }
    if (typeof raw !== 'number' || !Number.isInteger(raw)) return undefined;
    return STATUS_CODES[raw] ? raw : undefined;
  }

  private fromCode(
    code: AppErrorCode,
    requestId: string,
    retryAfterSeconds?: number,
    statusCode?: number,
  ): ErrorResponse {
    return {
      statusCode: statusCode ?? ERROR_CATALOG[code].statusCode,
      code,
      message: ERROR_CATALOG[code].message,
      details: [],
      requestId,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    };
  }
}
