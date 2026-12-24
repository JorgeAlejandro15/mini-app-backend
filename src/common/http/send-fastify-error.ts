import type { ErrorResponse } from '../errors/error-response.factory';

export interface FastifyReplyLike {
  code(statusCode: number): FastifyReplyLike;
  header(name: string, value: string): FastifyReplyLike;
  type(contentType: string): FastifyReplyLike;
  send(body: unknown): unknown;
}

export function sendFastifyError(
  reply: FastifyReplyLike,
  body: ErrorResponse,
): void {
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
