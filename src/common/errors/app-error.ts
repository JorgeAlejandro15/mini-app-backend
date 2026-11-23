import { AppErrorCode, ERROR_CATALOG, ErrorDetail } from './error-catalog';

export interface AppErrorOptions {
  message?: string;
  details?: ErrorDetail[];
  retryAfterSeconds?: number;
  statusCode?: number;
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly statusCode: number;
  readonly publicMessage: string;
  readonly details: ErrorDetail[];
  readonly retryAfterSeconds?: number;

  constructor(code: AppErrorCode, options: AppErrorOptions = {}) {
    const definition = ERROR_CATALOG[code];
    const message = options.message ?? definition.message;
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = options.statusCode ?? definition.statusCode;
    this.publicMessage = message;
    this.details = options.details ?? [];
    this.retryAfterSeconds = options.retryAfterSeconds;
    if (options.cause !== undefined) {
      Object.defineProperty(this, 'cause', {
        value: options.cause,
        enumerable: false,
      });
    }
  }
}
