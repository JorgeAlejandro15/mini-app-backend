import { randomUUID } from 'node:crypto';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error';
import { ErrorResponseFactory } from '../../common/errors/error-response.factory';
import { sendFastifyError } from '../../common/http/send-fastify-error';
import { RequestContextService } from '../../common/logging/request-context.service';
import { WebhookAbuseService } from './webhook-abuse.service';

const WEBHOOK_PATH = '/api/payments/webhook';
const SIGNATURE_PATTERN = /^sha256=[0-9a-f]{64}$/;
const TIMESTAMP_PATTERN = /^\d+$/;

interface HookRequest {
  method: string;
  url: string;
  ip: string;
  headers: Record<string, unknown>;
  requestContext?: { requestId: string };
  routeOptions?: { url?: string; bodyLimit?: number };
}

interface HookReply {
  code(statusCode: number): HookReply;
  header(name: string, value: string): HookReply;
  type(contentType: string): HookReply;
  send(body: unknown): HookReply;
}

export interface RouteOptionsLike {
  method?: unknown;
  url?: string;
  bodyLimit?: number;
}

interface HookFastify {
  addHook(name: 'onRoute', fn: (options: RouteOptionsLike) => void): void;
  addHook(
    name: 'onRequest',
    fn: (request: HookRequest, reply: HookReply, done: () => void) => void,
  ): void;
}

export interface WebhookRequestHooksDeps {
  config: AppConfigService;
  factory: ErrorResponseFactory;
  context: RequestContextService;
  abuse: WebhookAbuseService;
}

export function registerWebhookRequestHooks(
  fastify: HookFastify,
  deps: WebhookRequestHooksDeps,
): void {
  const { config, factory, context, abuse } = deps;

  fastify.addHook('onRoute', (routeOptions) => {
    const methods = routeOptions.method;
    const method = Array.isArray(methods) ? methods : [methods];
    if (
      method.some((item) => String(item).toUpperCase() === 'POST') &&
      routeOptions.url === WEBHOOK_PATH
    ) {
      routeOptions.bodyLimit = config.value.http.webhookBodyLimitBytes;
    }
  });

  fastify.addHook('onRequest', (request, reply, done) => {
    if (request.method.toUpperCase() !== 'POST') return done();
    if (request.url.split('?')[0] !== WEBHOOK_PATH) return done();

    const reject = (error: AppError): void => {
      const requestId =
        request.requestContext?.requestId ??
        context.get()?.requestId ??
        randomUUID();
      sendFastifyError(reply, factory.toResponse(error, requestId));
    };

    const rate = abuse.checkRequest(request.ip);
    if (!rate.allowed) {
      reject(
        new AppError('RATE_LIMITED', {
          retryAfterSeconds: rate.retryAfterSeconds,
        }),
      );
      return;
    }

    const rawContentType = request.headers['content-type'];
    const contentType = (
      typeof rawContentType === 'string' ? rawContentType : ''
    ).toLowerCase();
    if (contentType.split(';')[0].trim() !== 'application/json') {
      reject(new AppError('UNSUPPORTED_MEDIA_TYPE'));
      return;
    }

    const rawLength = request.headers['content-length'];
    if (rawLength !== undefined) {
      const length = Number(rawLength);
      if (
        !Number.isFinite(length) ||
        length > config.value.http.webhookBodyLimitBytes
      ) {
        reject(new AppError('PAYLOAD_TOO_LARGE'));
        return;
      }
    }

    const signature = request.headers['x-qvapay-signature'];
    const timestamp = request.headers['x-qvapay-timestamp'];
    if (
      typeof signature !== 'string' ||
      !SIGNATURE_PATTERN.test(signature) ||
      typeof timestamp !== 'string' ||
      !TIMESTAMP_PATTERN.test(timestamp)
    ) {
      reject(new AppError('INVALID_WEBHOOK_SIGNATURE'));
      return;
    }

    done();
  });
}
