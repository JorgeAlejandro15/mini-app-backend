export type QvaPayErrorKind = 'timeout' | 'http' | 'invalid_response';

export class QvaPayError extends Error {
  constructor(
    readonly kind: QvaPayErrorKind,
    message: string,
    readonly httpStatus?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'QvaPayError';
  }
}
