import { AppConfigService } from '../config/app-config.service';
import { RequestContextService } from './request-context.service';
import { AppLogger } from './app-logger.service';
import { LogWriter } from './log-writer';

class MemoryWriter implements LogWriter {
  lines: string[] = [];

  write(line: string): void {
    this.lines.push(line);
  }
}

describe('AppLogger', () => {
  const context = new RequestContextService();
  let writer: MemoryWriter;
  let logger: AppLogger;

  beforeEach(() => {
    writer = new MemoryWriter();
    const config = { value: { logLevel: 'debug' } } as AppConfigService;
    logger = new AppLogger(config, writer, context);
  });

  it('writes a JSON line with requestId, level and event', () => {
    context.run(
      { requestId: 'req-1', method: 'GET', route: '/api/health', startedAt: 1 },
      () => {
        logger.event(
          'info',
          'http.request.start',
          { route: '/api/health' },
          'HTTP',
        );
      },
    );

    const line = JSON.parse(writer.lines[0]) as Record<string, unknown>;
    expect(line.requestId).toBe('req-1');
    expect(line.level).toBe('info');
    expect(line.event).toBe('http.request.start');
    expect(line.context).toBe('HTTP');
  });

  it('sanitizes newlines, JWTs and data URIs', () => {
    logger.event('error', 'x', {
      message: 'a\nb eyJhbGciOi... data:image/png;base64,AAAA',
    });

    expect(writer.lines[0]).not.toContain('\n');
    expect(writer.lines[0]).toContain('[JWT]');
    expect(writer.lines[0]).toContain('[IMAGE]');
  });

  it('redacts forbidden field names', () => {
    logger.event('info', 'x', {
      authorization: 'Bearer secret',
      contactWhatsapp: '+5355555555',
    });

    expect(writer.lines[0]).not.toContain('Bearer secret');
    expect(writer.lines[0]).not.toContain('+5355555555');
  });

  it('respects LOG_LEVEL', () => {
    const config = { value: { logLevel: 'warn' } } as AppConfigService;
    const quiet = new AppLogger(config, writer, context);

    quiet.event('debug', 'hidden');
    quiet.event('error', 'shown');

    expect(writer.lines).toHaveLength(1);
    expect(writer.lines[0]).toContain('shown');
  });
});
