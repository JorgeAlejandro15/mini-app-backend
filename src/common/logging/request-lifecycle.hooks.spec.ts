import { AppConfigService } from '../config/app-config.service';
import { AppLogger } from './app-logger.service';
import { LogWriter } from './log-writer';
import { RequestContextService } from './request-context.service';
import { RequestLifecycleHooks } from './request-lifecycle.hooks';

class MemoryWriter implements LogWriter {
  lines: string[] = [];

  write(line: string): void {
    this.lines.push(line);
  }
}

describe('RequestLifecycleHooks', () => {
  it('sets x-request-id and logs exactly one start and one end line', () => {
    const writer = new MemoryWriter();
    const context = new RequestContextService();
    const logger = new AppLogger(
      { value: { logLevel: 'debug' } } as AppConfigService,
      writer,
      context,
    );
    const hooks = new RequestLifecycleHooks(context, logger);
    const registered: Record<string, (...args: any[]) => void> = {};
    const fastify = {
      addHook: (name: string, fn: (...args: any[]) => void) => {
        registered[name] = fn;
      },
    };
    hooks.register(fastify);

    const request = {
      method: 'GET',
      headers: { 'content-length': '12' },
      routeOptions: { url: '/api/health' },
    };
    const reply = { header: jest.fn() };
    registered.onRequest(request, reply, () => undefined);

    expect(reply.header).toHaveBeenCalledWith(
      'x-request-id',
      expect.any(String),
    );
    expect(writer.lines).toHaveLength(1);
    const start = JSON.parse(writer.lines[0]) as Record<string, unknown>;
    expect(start.event).toBe('http.request.start');

    registered.onResponse(request, { statusCode: 200 }, () => undefined);

    expect(writer.lines).toHaveLength(2);
    const end = JSON.parse(writer.lines[1]) as Record<string, unknown>;
    expect(end.event).toBe('http.request.end');
    expect(end.statusCode).toBe(200);
    expect(end.route).toBe('/api/health');
  });
});
