import { Inject, Injectable, LoggerService } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { LOG_WRITER } from './log-writer';
import type { LogWriter } from './log-writer';
import { RequestContextService } from './request-context.service';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;

type LogLevel = keyof typeof LEVELS;

const FORBIDDEN_KEYS = new Set([
  'authorization',
  'x-qvapay-signature',
  'app-id',
  'app-secret',
  'appSecret',
  'secret',
  'permission',
  'token',
  'jwt',
  'contactWhatsapp',
  'paidBy',
  'PaidBy',
  'transaction_uuid',
  'transactionUuid',
]);

const RESERVED_KEYS = new Set([
  'timestamp',
  'level',
  'event',
  'context',
  'requestId',
]);

@Injectable()
export class AppLogger implements LoggerService {
  constructor(
    private readonly config: AppConfigService,
    @Inject(LOG_WRITER) private readonly writer: LogWriter,
    private readonly context: RequestContextService,
  ) {}

  event(
    level: LogLevel,
    event: string,
    fields: Record<string, unknown> = {},
    contextName?: string,
  ): void {
    if (LEVELS[level] < LEVELS[this.config.value.logLevel]) return;

    const request = this.context.get();
    const line = {
      timestamp: new Date().toISOString(),
      level,
      event,
      context: contextName,
      requestId: request?.requestId,
      ...this.sanitize(fields),
    };
    this.writer.write(JSON.stringify(line));
  }

  log(message: unknown, ...optional: unknown[]): void {
    this.event('info', 'nest.log', {
      message: this.text(message),
      extra: optional.length,
    });
  }

  warn(message: unknown, ...optional: unknown[]): void {
    this.event('warn', 'nest.warn', {
      message: this.text(message),
      extra: optional.length,
    });
  }

  error(message: unknown, ...optional: unknown[]): void {
    this.event('error', 'nest.error', {
      message: this.text(message),
      extra: optional.length,
    });
  }

  debug(message: unknown, ...optional: unknown[]): void {
    this.event('debug', 'nest.debug', {
      message: this.text(message),
      extra: optional.length,
    });
  }

  verbose(message: unknown, ...optional: unknown[]): void {
    this.debug(message, ...optional);
  }

  private sanitize(fields: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (RESERVED_KEYS.has(key)) continue;
      result[key] = FORBIDDEN_KEYS.has(key)
        ? '[REDACTED]'
        : this.value(value, 0);
    }
    return result;
  }

  private value(input: unknown, depth: number): unknown {
    if (input === null || input === undefined) return input;
    if (typeof input === 'string') return this.text(input);
    if (typeof input === 'number' || typeof input === 'boolean') return input;
    if (depth >= 2) return '[NESTED]';
    if (Array.isArray(input))
      return input.slice(0, 20).map((item) => this.value(item, depth + 1));
    if (input instanceof Error) {
      return {
        name: input.name,
        message: this.text(input.message),
        stack: this.text(input.stack),
      };
    }
    if (typeof input === 'object') {
      const nested = input as Record<string, unknown>;
      const result: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(nested).slice(0, 20)) {
        result[key] = FORBIDDEN_KEYS.has(key)
          ? '[REDACTED]'
          : this.value(item, depth + 1);
      }
      return result;
    }
    return '[UNSUPPORTED]';
  }

  private text(input: unknown): string {
    const raw = typeof input === 'string' ? input : String(input);
    const printable = Array.from(raw)
      .map((char) => (char.charCodeAt(0) < 32 ? ' ' : char))
      .join('');
    return printable
      .replace(/data:[^\s;,]+;base64,[A-Za-z0-9+/=]+/g, '[IMAGE]')
      .replace(/eyJ[A-Za-z0-9_.-]+/g, '[JWT]')
      .slice(0, 256);
  }
}
