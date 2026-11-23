import { randomUUID } from 'node:crypto';
import { AppLogger } from './app-logger.service';
import { RequestContextService } from './request-context.service';

interface HookRequest {
  method: string;
  headers: Record<string, unknown>;
  routeOptions?: { url?: string };
  requestContext?: {
    requestId: string;
    method?: string;
    route?: string;
    startedAt: number;
    errorCode?: string;
  };
}

interface HookReply {
  statusCode: number;
  header?: (name: string, value: string) => void;
}

type Done = () => void;

export class RequestLifecycleHooks {
  constructor(
    private readonly context: RequestContextService,
    private readonly logger: AppLogger,
  ) {}

  register(fastify: {
    addHook: (name: string, fn: (...args: any[]) => void) => void;
  }): void {
    fastify.addHook(
      'onRequest',
      (request: HookRequest, reply: HookReply, done: Done) => {
        const requestId = randomUUID();
        const route = request.routeOptions?.url ?? 'unmatched';
        const context = {
          requestId,
          method: request.method,
          route,
          startedAt: Date.now(),
        };
        request.requestContext = context;
        reply.header?.('x-request-id', requestId);

        this.logger.event(
          'info',
          'http.request.start',
          {
            method: request.method,
            route,
            contentLength: Number(request.headers['content-length'] ?? 0),
          },
          'HTTP',
        );
        this.context.run(context, () => done());
      },
    );

    fastify.addHook(
      'onResponse',
      (request: HookRequest, reply: HookReply, done: Done) => {
        const current = request.requestContext ??
          this.context.get() ?? {
            requestId: 'unmatched',
            startedAt: Date.now(),
          };
        const statusCode = reply.statusCode;
        const level =
          statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';

        this.logger.event(
          level,
          'http.request.end',
          {
            method: current.method,
            route: request.routeOptions?.url ?? current.route ?? 'unmatched',
            statusCode,
            durationMs: Date.now() - current.startedAt,
            errorCode: current.errorCode,
          },
          'HTTP',
        );
        done();
      },
    );
  }
}
